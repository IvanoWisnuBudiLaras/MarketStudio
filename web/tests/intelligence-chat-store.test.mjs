import test from "node:test";
import assert from "node:assert/strict";
import {
  boundConversationForStorage,
  CHAT_HISTORY_DB_NAME,
  CHAT_HISTORY_DB_VERSION,
  CHAT_HISTORY_MAX_CONVERSATIONS,
  CHAT_HISTORY_MAX_MESSAGE_CHARS,
  CHAT_HISTORY_MAX_MESSAGES,
  CHAT_HISTORY_PARTITION_INDEX,
  CHAT_HISTORY_STORE_NAME,
  createIntelligenceChatStore,
  deriveConversationTitle,
  isValidPartitionKey,
  StalePartitionError,
} from "../app/intelligence-chat-store.ts";

/**
 * Minimal deterministic in-memory IDBFactory mock supporting multi-store
 * transactions, versioned schema upgrades, and abort/error semantics.
 */
function createMockIdbFactory(opts = {}) {
  const databases = new Map(opts.initialDatabases ?? []);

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
          transaction(storeNames) {
            const allowed = Array.isArray(storeNames) ? storeNames : [storeNames];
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
              objectStore(targetName) {
                if (!allowed.includes(targetName) && !state.stores.has(targetName)) {
                  throw new Error(`Store ${targetName} not found in transaction`);
                }
                return makeStoreProxy(state.stores.get(targetName), tx);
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
          req.transaction = {
            objectStore(targetName) {
              return makeStoreProxy(state.stores.get(targetName), null);
            },
          };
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
    { expectedGeneration: 0 },
  );
  await store.saveConversation(
    makeConv({ id: "c_a1_new", accountId: "usr_a", workspaceId: "ws_1", updatedAt: "2026-12-03T02:00:00.000Z" }),
    { expectedGeneration: 0 },
  );
  await store.saveConversation(
    makeConv({ id: "c_a2", accountId: "usr_a", workspaceId: "ws_2", updatedAt: "2026-12-03T03:00:00.000Z" }),
    { expectedGeneration: 0 },
  );
  await store.saveConversation(
    makeConv({ id: "c_b1", accountId: "usr_b", workspaceId: "ws_1", updatedAt: "2026-12-03T04:00:00.000Z" }),
    { expectedGeneration: 0 },
  );

  const listA1 = await store.listConversations("usr_a", "ws_1");
  assert.deepEqual(listA1.map((c) => c.id), ["c_a1_new", "c_a1_old"]);

  const listA2 = await store.listConversations("usr_a", "ws_2");
  assert.deepEqual(listA2.map((c) => c.id), ["c_a2"]);

  const listB1 = await store.listConversations("usr_b", "ws_1");
  assert.deepEqual(listB1.map((c) => c.id), ["c_b1"]);

  // Cross-partition delete must not delete or advance generation
  const crossGen = await store.deleteConversation("c_a1_new", "usr_b", "ws_1", {
    expectedGeneration: 0,
  });
  assert.equal(crossGen, 0);
  assert.equal((await store.listConversations("usr_a", "ws_1")).length, 2);

  await assert.rejects(() =>
    store.saveConversation(makeConv({ id: "c_a1_new", accountId: "usr_b", workspaceId: "ws_1" }), { expectedGeneration: 0 }),
  );

  const nextGen = await store.clearPartition("usr_a", "ws_1");
  assert.equal(nextGen, 1);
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
    { expectedGeneration: 0 },
  );

  assert.equal(saved.messages.length, CHAT_HISTORY_MAX_MESSAGES);
  assert.equal(saved.messages[0].id, "m_10");
  const last = saved.messages[saved.messages.length - 1];
  assert.equal(last.status, "cancelled");
  assert.equal(last.content.length, CHAT_HISTORY_MAX_MESSAGE_CHARS);
  assert.equal(deriveConversationTitle([{ role: "user", content: "  Halo   dunia  " }]), "Halo dunia");

  await store.saveConversation(makeConv({ id: "other_ws", accountId: "usr_a", workspaceId: "ws_2" }), {
    expectedGeneration: 0,
  });
  for (let i = 0; i < CHAT_HISTORY_MAX_CONVERSATIONS + 5; i += 1) {
    const ts = new Date(Date.UTC(2026, 11, 3, 0, i, 0)).toISOString();
    await store.saveConversation(
      makeConv({
        id: `c_cap_${String(i).padStart(2, "0")}`,
        accountId: "usr_a",
        workspaceId: "ws_1",
        updatedAt: ts,
      }),
      { expectedGeneration: 0 },
    );
  }

  const storedMap = factory._databases.get(CHAT_HISTORY_DB_NAME).stores.get(CHAT_HISTORY_STORE_NAME).records;
  const a1Stored = [...storedMap.values()].filter((r) => r.accountId === "usr_a" && r.workspaceId === "ws_1");
  assert.equal(a1Stored.length, CHAT_HISTORY_MAX_CONVERSATIONS);
  assert.equal(storedMap.has("c_cap_00"), false);
  assert.equal(storedMap.has("other_ws"), true);
});

test("storage errors, missing expectedGeneration, and invalid partitions fail explicitly without crashing", async () => {
  assert.equal(isValidPartitionKey("", "ws_1"), false);
  assert.equal(isValidPartitionKey("usr_1", ""), false);

  const missingStore = createIntelligenceChatStore(() => undefined);
  await assert.rejects(() => missingStore.listConversations("usr_a", "ws_1"), /IndexedDB/);
  await assert.rejects(() => missingStore.saveConversation(makeConv(), { expectedGeneration: 0 }), /IndexedDB/);
  await assert.rejects(() => missingStore.saveConversation(makeConv(), undefined), /expectedGeneration/);

  const failingOpenStore = createIntelligenceChatStore(() =>
    createMockIdbFactory({ failOpen: "Quota exceeded", throwSync: true }),
  );
  await assert.rejects(() => failingOpenStore.listConversations("usr_a", "ws_1"), /Quota exceeded/);

  const failingTxStore = createIntelligenceChatStore(() =>
    createMockIdbFactory({ failTx: "Disk full" }),
  );
  await assert.rejects(() => failingTxStore.saveConversation(makeConv(), { expectedGeneration: 0 }), /Disk full/);

  assert.throws(() =>
    boundConversationForStorage(makeConv({ accountId: "", workspaceId: "ws_1" })),
  );
});

test("two-connection cross-tab clearPartition atomically rejects stale save, prevents resurrection, keeps other partitions intact, and allows new conversation after clear", async () => {
  const sharedFactory = createMockIdbFactory();
  const conn1 = createIntelligenceChatStore(() => sharedFactory);
  const conn2 = createIntelligenceChatStore(() => sharedFactory);

  await conn2.saveConversation(makeConv({ id: "c_other_ws", accountId: "usr_a", workspaceId: "ws_2" }), {
    expectedGeneration: 0,
  });

  const initial1 = await conn1.loadPartition("usr_a", "ws_1");
  assert.equal(initial1.generation, 0);

  const pendingConv = makeConv({
    id: "c_tab1_inflight",
    accountId: "usr_a",
    workspaceId: "ws_1",
    messages: [{ id: "u1", role: "user", content: "Pesan tab 1", status: "done", toolCalls: [] }],
  });
  await conn1.saveConversation(pendingConv, { expectedGeneration: initial1.generation });

  const genAfterClear = await conn2.clearPartition("usr_a", "ws_1");
  assert.equal(genAfterClear, 1);

  await assert.rejects(
    () =>
      conn1.saveConversation(
        {
          ...pendingConv,
          messages: [
            ...pendingConv.messages,
            { id: "a1", role: "assistant", content: "Jawaban tab 1", status: "done", toolCalls: [] },
          ],
          updatedAt: "2026-12-03T05:00:00.000Z",
        },
        { expectedGeneration: initial1.generation },
      ),
    (err) => err instanceof StalePartitionError && err.currentGeneration === 1,
  );

  const afterClear = await conn2.loadPartition("usr_a", "ws_1");
  assert.deepEqual(afterClear.conversations, []);
  assert.equal(afterClear.generation, 1);
  assert.deepEqual((await conn2.listConversations("usr_a", "ws_2")).map((c) => c.id), ["c_other_ws"]);

  const newAfterClear = makeConv({
    id: "c_after_clear",
    accountId: "usr_a",
    workspaceId: "ws_1",
    title: "Baru setelah clear",
  });
  await conn1.saveConversation(newAfterClear, { expectedGeneration: afterClear.generation });
  assert.deepEqual((await conn2.listConversations("usr_a", "ws_1")).map((c) => c.id), ["c_after_clear"]);
});

test("two-connection cross-tab individual delete prevents resurrection without blocking other or new conversations", async () => {
  const sharedFactory = createMockIdbFactory();
  const conn1 = createIntelligenceChatStore(() => sharedFactory);
  const conn2 = createIntelligenceChatStore(() => sharedFactory);

  const convKeep = makeConv({ id: "c_keep", accountId: "usr_a", workspaceId: "ws_1", updatedAt: "2026-12-03T01:00:00.000Z" });
  const convDelete = makeConv({ id: "c_del", accountId: "usr_a", workspaceId: "ws_1", updatedAt: "2026-12-03T02:00:00.000Z" });
  await conn1.saveConversation(convKeep, { expectedGeneration: 0 });
  await conn1.saveConversation(convDelete, { expectedGeneration: 0 });

  const state1 = await conn1.loadPartition("usr_a", "ws_1");

  const genAfterDelete = await conn2.deleteConversation("c_del", "usr_a", "ws_1", {
    expectedGeneration: 0,
  });
  assert.equal(genAfterDelete, 1);

  // Stale delete of c_keep from conn1 at expectedGeneration=0 must ALSO fail CAS without mutating c_keep or adopting gen
  await assert.rejects(
    () =>
      conn1.deleteConversation("c_keep", "usr_a", "ws_1", {
        expectedGeneration: state1.generation,
      }),
    (err) => err instanceof StalePartitionError && err.currentGeneration === 1,
  );
  assert.deepEqual((await conn2.listConversations("usr_a", "ws_1")).map((c) => c.id), ["c_keep"]);

  await assert.rejects(
    () =>
      conn1.saveConversation(
        { ...convDelete, updatedAt: "2026-12-03T03:00:00.000Z" },
        { expectedGeneration: state1.generation },
      ),
    (err) => err instanceof StalePartitionError && err.currentGeneration === 1,
  );

  // Syncing to new generation allows creating new conversations without resurrecting c_del
  const synced = await conn1.loadPartition("usr_a", "ws_1");
  const convNew = makeConv({ id: "c_brand_new", accountId: "usr_a", workspaceId: "ws_1", updatedAt: "2026-12-03T04:00:00.000Z" });
  await conn1.saveConversation(convNew, { expectedGeneration: synced.generation });
  const finalIds = (await conn2.listConversations("usr_a", "ws_1")).map((c) => c.id);
  assert.deepEqual(finalIds, ["c_brand_new", "c_keep"]);
});

test("regression (>100 deletes): stale writer cannot resurrect conversation A after >100 subsequent creates and deletes", async () => {
  const sharedFactory = createMockIdbFactory();
  const conn1 = createIntelligenceChatStore(() => sharedFactory);
  const conn2 = createIntelligenceChatStore(() => sharedFactory);

  const convA = makeConv({ id: "conv_A", accountId: "usr_a", workspaceId: "ws_1" });
  await conn1.saveConversation(convA, { expectedGeneration: 0 });
  const loadedConn1 = await conn1.loadPartition("usr_a", "ws_1");
  assert.equal(loadedConn1.generation, 0);

  // Conn 2 deletes A, then creates and deletes 105 new conversations in the same partition
  let gen = await conn2.deleteConversation("conv_A", "usr_a", "ws_1", { expectedGeneration: 0 });
  assert.equal(gen, 1);

  for (let i = 0; i < 105; i += 1) {
    const tempId = `conv_churn_${i}`;
    await conn2.saveConversation(makeConv({ id: tempId, accountId: "usr_a", workspaceId: "ws_1" }), {
      expectedGeneration: gen,
    });
    gen = await conn2.deleteConversation(tempId, "usr_a", "ws_1", { expectedGeneration: gen });
  }
  assert.equal(gen, 106);

  // Conn 1 attempts to save A using old expectedGeneration=0 -> MUST fail, zero resurrection
  await assert.rejects(
    () =>
      conn1.saveConversation(
        { ...convA, updatedAt: "2026-12-03T10:00:00.000Z" },
        { expectedGeneration: loadedConn1.generation },
      ),
    (err) => err instanceof StalePartitionError && err.currentGeneration === 106,
  );

  const finalState = await conn2.loadPartition("usr_a", "ws_1");
  assert.deepEqual(finalState.conversations, []);
  assert.equal(finalState.generation, 106);
});

test("schema upgrade v1 to v2 preserves existing history without deletion", async () => {
  const v1Record = makeConv({ id: "legacy_v1_conv", accountId: "usr_v1", workspaceId: "ws_v1" });
  const v1StoreRecords = new Map([[v1Record.id, v1Record]]);
  const v1Indexes = new Map([[CHAT_HISTORY_PARTITION_INDEX, ["accountId", "workspaceId"]]]);
  const initialDatabases = new Map([
    [
      CHAT_HISTORY_DB_NAME,
      {
        version: 1,
        stores: new Map([
          [
            CHAT_HISTORY_STORE_NAME,
            { keyPath: "id", records: v1StoreRecords, indexes: v1Indexes },
          ],
        ]),
      },
    ],
  ]);

  const factory = createMockIdbFactory({ initialDatabases });
  const store = createIntelligenceChatStore(() => factory);

  const loaded = await store.loadPartition("usr_v1", "ws_v1");
  assert.equal(factory._databases.get(CHAT_HISTORY_DB_NAME).version, CHAT_HISTORY_DB_VERSION);
  assert.equal(loaded.generation, 0);
  assert.deepEqual(loaded.conversations.map((c) => c.id), ["legacy_v1_conv"]);
});
