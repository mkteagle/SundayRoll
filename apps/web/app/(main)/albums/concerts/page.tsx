import { redirect } from "next/navigation";

export default function ConcertsPage() {
  redirect("/events#concerts");
}
