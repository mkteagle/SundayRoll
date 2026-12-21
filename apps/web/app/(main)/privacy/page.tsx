import { pageMetadata } from "@/lib/public-site";
import Content from "./content";

export const metadata = pageMetadata("/privacy", "Privacy policy", "How SundayRoll handles photo storage, account data and analytics.");

export default function Page() {
  return <Content />;
}
