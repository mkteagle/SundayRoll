import type { Metadata } from "next";
import { MotionGallery } from "@/components/kx/motion-gallery";

export const metadata: Metadata = { title: "Videos" };

export default function VideosPage() {
  return <MotionGallery />;
}
