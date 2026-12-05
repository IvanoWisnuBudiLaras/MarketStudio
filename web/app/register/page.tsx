import { isLocalAiEnabled, isLocalDevMode, isRegistrationClosed } from "../lib/runtime-mode";
import Studio from "../studio";

export const dynamic = "force-dynamic";

export default function RegisterPage() {
  return <Studio destination="business" initialAuthMode="register" aiEnabled={isLocalAiEnabled()} devAuthEnabled={isLocalDevMode()} registrationClosed={isRegistrationClosed()} trialRegistration={(process.env.MARKETSTUDIO_REGISTRATION_MODE ?? "").trim().toLowerCase() === "trial"} />;
}
