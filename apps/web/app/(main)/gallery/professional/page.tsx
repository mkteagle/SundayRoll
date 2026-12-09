import type { Metadata } from "next";
import { ChronologicalLibrary } from "@/components/kx/chronological-library";

export const metadata: Metadata = { title: "Professional Photos" };

export default function ProfessionalPhotosPage() {
  return <ChronologicalLibrary professionalOnly />;
}
