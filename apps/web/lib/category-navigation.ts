import { eventCategories, eventCategoryURL } from "@/components/kx/album-card";

export const categorySections = [
  {
    id: "events",
    title: "Events",
    description: "Weddings, concerts, celebrations, and holidays",
    href: "/albums/events",
    links: [],
  },
  {
    id: "people-and-pets",
    title: "People & pets",
    description: "Familiar faces and favorite animals",
    href: "/categories/people-and-pets",
    links: [
      { label: "People", href: "/people", description: "Browse photos by person." },
      { label: "Pets and animals", href: "/animals", description: "Find dogs, cats, and other animals." },
      { label: "People together", href: "/together", description: "Find photos with two or more people together." },
    ],
  },
  {
    id: "places",
    title: "Places",
    description: "Locations and landmarks",
    href: "/categories/places",
    links: [
      { label: "Locations", href: "/locations", description: "See where your photos were taken on a map." },
      { label: "Landmarks", href: "/landmarks", description: "Browse scenes such as beaches, mountains, and forests." },
    ],
  },
  {
    id: "photos-and-videos",
    title: "Photos & videos",
    description: "Favorites, videos, Live Photos, and professional photos",
    href: "/categories/photos-and-videos",
    links: [
      { label: "Favorites", href: "/favorites", description: "See the items you’ve marked with a heart." },
      { label: "Videos", href: "/videos", description: "Watch videos from your library." },
      { label: "Live Photos", href: "/live-photos", description: "Browse still photos with a short moment of motion." },
      { label: "Professional Photos", href: "/gallery/professional", description: "Find photos from professional sessions." },
    ],
  },
  {
    id: "things",
    title: "Things",
    description: "Objects, vehicles, and colors",
    href: "/categories/things",
    links: [
      { label: "Objects", href: "/objects", description: "Find photos by what’s in the frame." },
      { label: "Vehicles", href: "/vehicles", description: "Browse cars and other vehicles." },
      { label: "Colors", href: "/colors", description: "Find photos by their dominant color." },
    ],
  },
] as const;

export type CategorySectionId = (typeof categorySections)[number]["id"];

export const featuredEventLinks = (["concerts", "birthdays", "christmas-cards"] as const)
  .map(id => ({ label: eventCategories[id], href: eventCategoryURL(id) }));

export function getCategorySection(id: string) {
  return categorySections.find(section => section.id === id && section.id !== "events");
}
