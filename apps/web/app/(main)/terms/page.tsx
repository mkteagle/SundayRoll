import { pageMetadata } from "@/lib/public-site";
import Content from "./content";

export const metadata = pageMetadata("/terms", "Terms of service", "Terms for using SundayRoll and hosting your household photo library.");

export default function Page() {
  return <Content />;
}
