import { isLocalAiEnabled, isLocalDevMode } from "./lib/runtime-mode";
import Studio from "./studio";

export const dynamic = "force-dynamic";

export default function BusinessPage() {
  return <Studio destination="business" aiEnabled={isLocalAiEnabled()} devAuthEnabled={isLocalDevMode()} />;
}
