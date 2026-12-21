import { pageMetadata } from "@/lib/public-site";
import Content from "./content";

export const metadata = pageMetadata("/demo", "Explore the SundayRoll demo", "Explore a sample photo library and browse groups of people, pets and vehicles.");

export default function Page() {
  return <Content />;
}
