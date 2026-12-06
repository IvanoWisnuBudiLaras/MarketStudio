import { notFound } from "next/navigation";
import { isLocalDevMode } from "../lib/runtime-mode";
import DesignPreview from "./preview";

export const dynamic = "force-dynamic";

/** An isolated design surface, never an authenticated application session. */
export default function DesignPreviewPage() {
  if (!isLocalDevMode() || process.env.MARKETSTUDIO_DESIGN_PREVIEW !== "1") notFound();
  return <DesignPreview />;
}
