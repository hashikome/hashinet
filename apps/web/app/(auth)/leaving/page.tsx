import type { Metadata } from "next";
import { Leaving } from "./leaving";

export const metadata: Metadata = { title: "Your account · HashiNet", robots: { index: false } };

export default function LeavingPage() {
  return <Leaving />;
}
