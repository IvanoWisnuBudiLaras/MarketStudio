import { isLocalAiEnabled, isLocalDevMode, isRegistrationClosed } from "../lib/runtime-mode";
import Studio from "../studio";

export const dynamic = "force-dynamic";
export const metadata = { title: "Lembar Kerja | MarketStudio" };

export default function WorksheetPage() {
  return (
    <Studio
      destination="worksheet"
      aiEnabled={isLocalAiEnabled()}
      devAuthEnabled={isLocalDevMode()}
      registrationClosed={isRegistrationClosed()}
      trialRegistration={(process.env.MARKETSTUDIO_REGISTRATION_MODE ?? "").trim().toLowerCase() === "trial"}
    />
  );
}
