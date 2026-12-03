import test from "node:test";
import assert from "node:assert/strict";
import {
  boundConversationForStorage,
  CHAT_HISTORY_DB_NAME,
  CHAT_HISTORY_MAX_CONVERSATIONS,
  CHAT_HISTORY_MAX_MESSAGE_CHARS,
  CHAT_HISTORY_MAX_MESSAGES,
  CHAT_HISTORY_STORE_NAME,
  createIntelligenceChatStore,
  deriveConversationTitle,
  isValidPartitionKey,
} from "../app/intelligence-chat-store.ts";

/**
 * Minimal deterministic in-memory IDBFactory mock for testing real transaction,
 * index range, and abort/error semantics without browser binaries.
 */
function createMockIdbFactory(opts = {}) {
  const databases = new Map();

  function makeRequest() {
    return {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
      onblocked: null,
    };
  }

  function schedule(fn) {
    queueMicrotask(fn);
  }

  return {
    _databases: databases,
    open(name, version = 1) {
      if (opts.failOpen) {
        if (opts.throwSync) throw new Error(opts.failOpen);
        const req = makeRequest();
        schedule(() => {
          req.error = new Error(opts.failOpen);
          req.onerror?.({ target: req });
        });
        return req;
      }

      const req = makeRequest();
      schedule(() => {
        let state = databases.get(name);
        const needsUpgrade = !state || state.version < version;
        if (!state) {
          state = { version, stores: new Map() };
          databases.set(name, state);
        } else {
          state.version = version;
        }

        const db = {
          objectStoreNames: {
            contains: (storeName) => state.stores.has(storeName),
          },
          createObjectStore(storeName, keyOpts) {
            const storeState = {
              keyPath: keyOpts.keyPath,
              records: new Map(),
              indexes: new Map(),
            };
            state.stores.set(storeName, storeState);
            return makeStoreProxy(storeState, null);
          },
          transaction(storeName) {
            const storeState = state.stores.get(storeName);
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              error: null,
              _aborted: false,
              _pending: 0,
              _maybeComplete() {
                if (this._aborted) return;
                if (this._pending === 0) {
                  schedule(() => {
                    if (!this._aborted) this.oncomplete?.({ target: this });
                  });
                }
              },
              abort() {
                if (this._aborted) return;
                this._aborted = true;
                schedule(() => this.onabort?.({ target: this }));
              },
              objectStore() {
                return makeStoreProxy(storeState, tx);
              },
            };
            schedule(() => tx._maybeComplete());
            return tx;
          },
          close() {},
        };

        function makeStoreProxy(storeState, tx) {
          function track(fn) {
            if (tx) tx._pending += 1;
            const r = makeRequest();
            schedule(() => {
              if (tx?._aborted) return;
              try {
                if (opts.failTx) {
                  throw new Error(opts.failTx);
                }
                r.result = fn();
                r.onsuccess?.({ target: r });
              } catch (err) {
                r.error = err;
                if (tx) {
                  tx.error = err;
                  tx._aborted = true;
                  tx.onerror?.({ target: tx });
                }
                r.onerror?.({ target: r });
              } finally {
                if (tx) {
                  tx._pending -= 1;
                  tx._maybeComplete();
                }
              }
            });
            return r;
          }

          return {
            indexNames: {
              contains: (idxName) => storeState.indexes.has(idxName),
            },
            createIndex(idxName, keyPath) {
              storeState.indexes.set(idxName, keyPath);
              return {};
            },
            put(value) {
              return track(() => {
                const key = value[storeState.keyPath];
                storeState.records.set(key, structuredClone(value));
                return key;
              });
            },
            get(key) {
              return track(() => {
                const hit = storeState.records.get(key);
                return hit ? structuredClone(hit) : undefined;
              });
            },
            delete(key) {
              return track(() => {
                storeState.records.delete(key);
              });
            },
            index(idxName) {
              const keyPath = storeState.indexes.get(idxName);
              return {
                getAll(range) {
                  return track(() => {
                    const target = range?.lower ?? range;
                    const out = [];
                    for (const rec of storeState.records.values()) {
                      const matches = Array.isArray(keyPath)
                        ? keyPath.every((k, i) => rec[k] === target[i])
                        : rec[keyPath] === target;
                      if (matches) out.push(structuredClone(rec));
                    }
                    return out;
                  });
                },
              };
            },
          };
        }

        req.result = db;
        if (needsUpgrade) {
          req.transaction = db.transaction(CHAT_HISTORY_STORE_NAME, "versionchange");
          req.onupgradeneeded?.({ target: req });
        }
        req.onsuccess?.({ target: req });
      });
      return req;
    },
  };
}

// Polyfill minimal IDBKeyRange for Node tests
globalThis.IDBKeyRange = {
  only(value) {
    return { lower: value, upper: value };
  },
};

function makeConv(overrides = {}) {
  return {
    id: overrides.id ?? `chat_${Math.random().toString(36).slice(2, 8)}`,
    accountId: overrides.accountId ?? "usr_a",
    workspaceId: overrides.workspaceId ?? "ws_1",
    title: overrides.title ?? "Ringkasan omzet",
    messages: overrides.messages ?? [
      { id: "u1", role: "user", content: "Ringkasan omzet?", status: "done", toolCalls: [] },
      { id: "a1", role: "assistant", content: "Omzet Rp 50.000", status: "done", toolCalls: [] },
    ],
    createdAt: overrides.createdAt ?? "2026-12-03T01:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-12-03T01:00:00.000Z",
  };
}

test("partition isolation: accounts, workspaces, delete guard, clear active partition only", async () => {
  const factory = createMockIdbFactory();
  const store = createIntelligenceChatStore(() => factory);

  await store.saveConversation(
    makeConv({ id: "c_a1_old", accountId: "usr_a", workspaceId: "ws_1", updatedAt: "2026-12-03T01:00:00.000Z" }),
  );
  await store.saveConversation(
    makeConv({ id: "c_a1_new", accountId: "usr_a", workspaceId: "ws_1", updatedAt: "2026-12-03T02:00:00.000Z" }),
  );
  await store.saveConversation(
    makeConv({ id: "c_a2", accountId: "usr_a", workspaceId: "ws_2", updatedAt: "2026-12-03T03:00:00.000Z" }),
  );
  await store.saveConversation(
    makeConv({ id: "c_b1", accountId: "usr_b", workspaceId: "ws_1", updatedAt: "2026-12-03T04:00:00.000Z" }),
  );

  // Sorted newest-first within partition
  const listA1 = await store.listConversations("usr_a", "ws_1");
  assert.deepEqual(listA1.map((c) => c.id), ["c_a1_new", "c_a1_old"]);

  const listA2 = await store.listConversations("usr_a", "ws_2");
  assert.deepEqual(listA2.map((c) => c.id), ["c_a2"]);

  const listB1 = await store.listConversations("usr_b", "ws_1");
  assert.deepEqual(listB1.map((c) => c.id), ["c_b1"]);

  // Cross-partition delete must be ignored
  await store.deleteConversation("c_a1_new", "usr_b", "ws_1");
  assert.equal((await store.listConversations("usr_a", "ws_1")).length, 2);

  // Cross-partition ID overwrite must abort
  await assert.rejects(() =>
    store.saveConversation(makeConv({ id: "c_a1_new", accountId: "usr_b", workspaceId: "ws_1" })),
  );

  // Clear active partition (usr_a, ws_1) leaves (usr_a, ws_2) and (usr_b, ws_1) intact
  await store.clearPartition("usr_a", "ws_1");
  assert.deepEqual(await store.listConversations("usr_a", "ws_1"), []);
  assert.deepEqual((await store.listConversations("usr_a", "ws_2")).map((c) => c.id), ["c_a2"]);
  assert.deepEqual((await store.listConversations("usr_b", "ws_1")).map((c) => c.id), ["c_b1"]);
});

test("bounding: message count, char length, streaming normalization, and max conversations pruning", async () => {
  const factory = createMockIdbFactory();
  const store = createIntelligenceChatStore(() => factory);

  const manyMessages = Array.from({ length: CHAT_HISTORY_MAX_MESSAGES + 10 }, (_, idx) => ({
    id: `m_${idx}`,
    role: idx % 2 === 0 ? "user" : "assistant",
    content: idx === CHAT_HISTORY_MAX_MESSAGES + 9 ? "z".repeat(CHAT_HISTORY_MAX_MESSAGE_CHARS + 500) : `msg-${idx}`,
    status: idx === CHAT_HISTORY_MAX_MESSAGES + 9 ? "streaming" : "done",
    toolCalls: [],
  }));

  const saved = await store.saveConversation(
    makeConv({
      id: "bounded_1",
      accountId: "usr_a",
      workspaceId: "ws_1",
      title: "",
      messages: manyMessages,
    }),
  );

  assert.equal(saved.messages.length, CHAT_HISTORY_MAX_MESSAGES);
  assert.equal(saved.messages[0].id, "m_10");
  const last = saved.messages[saved.messages.length - 1];
  assert.equal(last.status, "cancelled");
  assert.equal(last.content.length, CHAT_HISTORY_MAX_MESSAGE_CHARS);
  assert.equal(deriveConversationTitle([{ role: "user", content: "  Halo   dunia  " }]), "Halo dunia");

  // Exceed CHAT_HISTORY_MAX_CONVERSATIONS in one partition; oldest pruned, other partition untouched
  await store.saveConversation(makeConv({ id: "other_ws", accountId: "usr_a", workspaceId: "ws_2" }));
  for (let i = 0; i < CHAT_HISTORY_MAX_CONVERSATIONS + 5; i += 1) {
    const ts = new Date(Date.UTC(2026, 11, 3, 0, i, 0)).toISOString();
    await store.saveConversation(
      makeConv({
        id: `c_cap_${String(i).padStart(2, "0")}`,
        accountId: "usr_a",
        workspaceId: "ws_1",
        updatedAt: ts,
      }),
    );
  }

  const storedMap = factory._databases.get(CHAT_HISTORY_DB_NAME).stores.get(CHAT_HISTORY_STORE_NAME).records;
  const a1Stored = [...storedMap.values()].filter((r) => r.accountId === "usr_a" && r.workspaceId === "ws_1");
  assert.equal(a1Stored.length, CHAT_HISTORY_MAX_CONVERSATIONS);
  assert.equal(storedMap.has("c_cap_00"), false);
  assert.equal(storedMap.has("other_ws"), true);
});

test("storage errors and invalid partitions fail explicitly without crashing", async () => {
  assert.equal(isValidPartitionKey("", "ws_1"), false);
  assert.equal(isValidPartitionKey("usr_1", ""), false);

  const missingStore = createIntelligenceChatStore(() => undefined);
  await assert.rejects(() => missingStore.listConversations("usr_a", "ws_1"), /IndexedDB/);
  await assert.rejects(() => missingStore.saveConversation(makeConv()), /IndexedDB/);

  const failingOpenStore = createIntelligenceChatStore(() =>
    createMockIdbFactory({ failOpen: "Quota exceeded", throwSync: true }),
  );
  await assert.rejects(() => failingOpenStore.listConversations("usr_a", "ws_1"), /Quota exceeded/);

  const failingTxStore = createIntelligenceChatStore(() =>
    createMockIdbFactory({ failTx: "Disk full" }),
  );
  await assert.rejects(() => failingTxStore.saveConversation(makeConv()), /Disk full/);

  assert.throws(() =>
    boundConversationForStorage(makeConv({ accountId: "", workspaceId: "ws_1" })),
  );
});

test("cross-tab clear vs pending save: second-tab clearPartition before first-tab final save causes resurrection without cross-tab guard", async () => {
  const sharedFactory = createMockIdbFactory();
  const tab1Store = createIntelligenceChatStore(() => sharedFactory);
  const tab2Store = createIntelligenceChatStore(() => sharedFactory);

  // Tab 1 persists initial user prompt while SSE turn is still streaming
  const pendingConv = makeConv({
    id: "c_tab1_inflight",
    accountId: "usr_a",
    workspaceId: "ws_1",
    messages: [{ id: "u1", role: "user", content: "Pesan tab 1", status: "done", toolCalls: [] }],
  });
  await tab1Store.saveConversation(pendingConv);

  // Tab 2 clears active partition while Tab 1's SSE turn is still in progress
  await tab2Store.clearPartition("usr_a", "ws_1");
  assert.deepEqual(await tab2Store.listConversations("usr_a", "ws_1"), []);

  // Tab 1's SSE turn finishes and persists final response using Tab 1's local state
  await tab1Store.saveConversation({
    ...pendingConv,
    messages: [
      ...pendingConv.messages,
      { id: "a1", role: "assistant", content: "Jawaban tab 1", status: "done", toolCalls: [] },
    ],
    updatedAt: "2026-12-03T05:00:00.000Z",
  });

  // Evidence: c_tab1_inflight is resurrected in IndexedDB across tabs
  const afterBoth = await tab2Store.listConversations("usr_a", "ws_1");
  assert.deepEqual(afterBoth.map((c) => c.id), ["c_tab1_inflight"]);
});
