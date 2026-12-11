import type { Metadata } from "next";
import { MotionGallery } from "@/components/kx/motion-gallery";

export const metadata: Metadata = { title: "Live Photos" };

export default function LivePhotosPage() {
  return <MotionGallery live />;
}
