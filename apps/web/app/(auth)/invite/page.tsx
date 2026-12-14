import type { Metadata } from "next";
import { AcceptInvitation } from "./accept";

export const metadata: Metadata = {
  title: "Your invitation · HashiNet",
  robots: { index: false, follow: false },
  // The link's token is read once and taken out of the address; no referrer either.
  referrer: "no-referrer",
};

export default function InvitePage() {
  return <AcceptInvitation />;
}
