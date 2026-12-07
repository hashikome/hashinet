import type { Metadata } from "next";
import { ResetPassword } from "./reset";

export const metadata: Metadata = {
  title: "Choose a new password · HashiNet",
  robots: { index: false, follow: false },
  // The token is in the fragment, which never leaves the browser; no referrer either.
  referrer: "no-referrer",
};

export default function ResetPasswordPage() {
  return <ResetPassword />;
}
