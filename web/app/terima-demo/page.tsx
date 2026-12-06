import Link from "next/link";
import InvitationForm from "./invitation-form";

export const metadata = { title: "Terima akses demo | MarketStudio", robots: { index: false, follow: false } };

export default function AcceptDemoPage() {
  return <main className="mx-auto grid max-w-md gap-4 p-6">
    <h1>Terima akses demo</h1>
    <p>Gunakan kode dari Product Owner untuk menetapkan kata sandi akun demo.</p>
    <InvitationForm />
    <Link href="/privasi" target="_blank" rel="noopener">Pemberitahuan privasi</Link>
  </main>;
}
