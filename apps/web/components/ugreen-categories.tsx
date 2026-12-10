"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLightbox, type LightboxPhoto } from "@/components/photo-lightbox";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { KxEmpty, KxErrorBanner, KxSkeletonCards, KxSkeletonGrid } from "@/components/kx/states";
import { thumbUrl } from "@/components/kx/photos";
import { BACKEND, fmt } from "@/lib/constants";
import { useUser } from "@/lib/use-user";

interface Category {
  source_label: string;
  name: string;
  photo_count: number;
  cover_photo_id: string;
}

interface CategoryPhoto {
  photo_id: string;
  photo_title: string;
  media_kind: "photo" | "video";
  duration_seconds: number | null;
  flickr_url: string | null;
}

export interface UgreenPhotoPage {
  photos: CategoryPhoto[];
  next_cursor: string | null;
  count?: number;
}

async function loadCategories<T>(path: string, signal: AbortSignal, error: string): Promise<T> {
  const response = await fetch(`${BACKEND}/ugreen/categories${path}`, { signal });
  if (!response.ok) throw new Error(error);
  return response.json();
}

interface NamedPet {
  id: string;
  name: string;
  photo_count: number;
  cover_photo_id: string | null;
}

const PETS_KEY = ["named-pets"] as const;
const PET_PHOTO_LIMIT = 250;

function petPhotos(id: string) {
  return `/pets/${id}/photos`;
}

async function petsRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BACKEND}/ugreen/pets${path}`, init);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(typeof body?.detail === "string" ? body.detail : "Pet profiles could not be saved or loaded.");
  }
  return response.json();
}

function categoryPhotos(label: string) {
  return `/categories/photos?${new URLSearchParams({ label })}`;
}

const CATEGORY_TITLES = {
  animals: "Animals",
  objects: "Objects",
  scenes: "Landmarks",
};

export function UgreenCategories({ group }: { group: keyof typeof CATEGORY_TITLES }) {
  const title = CATEGORY_TITLES[group];
  const section = useRef<HTMLElement>(null);
  const [active, setActive] = useState<Category | null>(null);
  const [alphabetical, setAlphabetical] = useState(false);
  const [activePet, setActivePet] = useState<NamedPet | null>(null);
  const { isAdmin } = useUser();
  const pets = useQuery({
    queryKey: PETS_KEY,
    queryFn: ({ signal }) => petsRequest<{ pets: NamedPet[] }>("", { signal }),
    enabled: group === "animals",
  });
  const profiles = pets.data?.pets ?? [];
  const pet = profiles.find(profile => profile.id === activePet?.id) ?? activePet;
  const openPet = (profile: NamedPet) => {
    setActive(null);
    setActivePet(profile);
    section.current?.closest(".kx-content")?.scrollTo({ top: 0 });
  };
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ["ugreen-categories", group],
    queryFn: ({ signal }) => loadCategories<{ categories: Category[] }>(`?group=${group}`, signal, "Categories could not be loaded."),
    staleTime: 60_000,
  });
  const sorted = useMemo(() => {
    const categories = data?.categories ?? [];
    return alphabetical ? [...categories].sort((a, b) => a.name.localeCompare(b.name)) : categories;
  }, [alphabetical, data]);

  return <main className="kx-page" ref={section}>
    <h1 className="kx-title">{pet?.name ?? active?.name ?? title}</h1>
    {pet ? <>
        <div className="kx-chiprow">
          <button className="kx-chip" onClick={() => setActivePet(null)}>Back to Animals</button>
        </div>
        <PetGallery key={pet.id} endpoint={petPhotos(pet.id)} editable={isAdmin} pet={pet}
          profiles={profiles} onSaved={setActivePet} />
      </> : active ? (
      <>
        <div className="kx-chiprow">
          <button className="kx-chip" onClick={() => setActive(null)}>Back to {title.toLowerCase()}</button>
          <span className="kx-cardmeta">{fmt.format(active.photo_count)} {active.photo_count === 1 ? "photo" : "photos"}</span>
        </div>
        {group === "animals" ? <PetGallery key={active.source_label}
          endpoint={categoryPhotos(active.source_label)} editable={isAdmin && pets.isSuccess}
          profiles={profiles} onSaved={openPet} />
          : <UgreenPhotoGallery endpoint={categoryPhotos(active.source_label)} />}
      </>
    ) : (
      <>
        {group === "animals" && <section className="kx-named-pets" aria-labelledby="named-pets-heading">
          <h2 id="named-pets-heading">Named pets</h2>
          {pets.isPending && <KxSkeletonCards count={2} minWidth={180} height={140} />}
          {pets.isError && <KxErrorBanner detail="Named pets could not be loaded." onRetry={() => void pets.refetch()} />}
          {pets.isSuccess && profiles.length === 0 && <p className="kx-cardmeta">
            {isAdmin ? "Open an animal category and select photos to name a pet." : "No named pets yet."}
          </p>}
          {profiles.length > 0 && <div className="kx-objectgrid">
            {profiles.map(profile => <button key={profile.id} className="kx-card-lift kx-objectcard kx-pet-card"
              onClick={() => openPet(profile)}>
              {profile.cover_photo_id ? <OptimizedPhoto photoId={profile.cover_photo_id} />
                : <span className="kx-pet-cover" aria-hidden="true" />}
              <span className="kx-objectcard-body">
                <strong>{profile.name}</strong>
                <span className="kx-cardmeta">{fmt.format(profile.photo_count)} {profile.photo_count === 1 ? "photo" : "photos"}</span>
              </span>
            </button>)}
          </div>}
        </section>}
        {sorted.length > 0 && <div className="kx-chiprow" role="group" aria-label="Sort categories">
          <button className={`kx-chip${alphabetical ? "" : " is-active"}`} aria-pressed={!alphabetical} onClick={() => setAlphabetical(false)}>Most photos</button>
          <button className={`kx-chip${alphabetical ? " is-active" : ""}`} aria-pressed={alphabetical} onClick={() => setAlphabetical(true)}>A–Z</button>
        </div>}
        {isError && <KxErrorBanner detail="Categories could not be loaded." onRetry={() => void refetch()} />}
        {isPending && <KxSkeletonCards count={8} minWidth={180} height={170} />}
        {!isPending && !isError && sorted.length === 0 && <KxEmpty title="No categories yet" body="Categories appear here after UGREEN labels are synced." />}
        <div className="kx-objectgrid">
          {sorted.map(category => (
            <button key={category.source_label} className="kx-card-lift kx-objectcard" onClick={() => {
              setActive(category);
              section.current?.closest(".kx-content")?.scrollTo({ top: 0 });
            }}>
              <OptimizedPhoto photoId={category.cover_photo_id} />
              <span className="kx-objectcard-body">
                <strong>{category.name}</strong>
                <span className="kx-cardmeta">{fmt.format(category.photo_count)}</span>
              </span>
            </button>
          ))}
        </div>
      </>
    )}
  </main>;
}

function PetGallery({ endpoint, editable, pet, profiles, onSaved }: {
  endpoint: string;
  editable: boolean;
  pet?: NamedPet;
  profiles: NamedPet[];
  onSaved: (profile: NamedPet) => void;
}) {
  const client = useQueryClient();
  const petField = useId();
  const [mode, setMode] = useState<"select" | "rename" | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [newId, setNewId] = useState("");
  const enabled = editable && mode !== null;
  const creating = mode === "select" && !pet && !target;
  const needsName = mode === "rename" || creating;
  const mutation = useMutation({
    mutationFn: async () => {
      let path: string;
      let method: string;
      let body: object;
      if (mode === "rename" && pet) {
        path = `/${pet.id}`;
        method = "PATCH";
        body = { name: name.trim() };
      } else if (creating) {
        path = "";
        method = "POST";
        body = { id: newId, name: name.trim(), photo_ids: selected };
      } else {
        path = `/${pet?.id ?? target}/photos`;
        method = "PUT";
        body = pet ? { remove: selected } : { add: selected };
      }
      return petsRequest<NamedPet>(path, {
        method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
    },
    onSuccess: async saved => {
      client.setQueryData<{ pets: NamedPet[] }>(PETS_KEY, previous => ({
        pets: [...(previous?.pets.filter(profile => profile.id !== saved.id) ?? []), saved]
          .sort((first, second) => first.name.localeCompare(second.name)),
      }));
      await client.invalidateQueries({ queryKey: ugreenPhotoGalleryKey(petPhotos(saved.id)) });
      setMode(null);
      setSelected([]);
      onSaved(saved);
      void client.invalidateQueries({ queryKey: PETS_KEY });
    },
  });

  const start = (next: "select" | "rename") => {
    mutation.reset();
    setMode(next);
    setSelected([]);
    setTarget("");
    setName(next === "rename" ? pet?.name ?? "" : "");
    if (next === "select" && !pet) setNewId(crypto.randomUUID());
  };

  const selectable = enabled && mode === "select";
  const togglePhoto = (id: string) => {
    if (mutation.isPending) return;
    setSelected(ids => ids.includes(id) ? ids.filter(value => value !== id)
      : ids.length < PET_PHOTO_LIMIT ? [...ids, id] : ids);
  };
  const canSave = (!needsName || name.trim().length > 0) && (mode === "rename" || selected.length > 0);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canSave && !mutation.isPending) mutation.mutate();
  };

  return <>
    {editable && !enabled && <div className="kx-chiprow">
      {pet && <button className="kx-chip" onClick={() => start("rename")}>Rename pet</button>}
      <button className="kx-chip" onClick={() => start("select")}>
        {pet ? "Remove photos" : "Select photos for a pet"}
      </button>
    </div>}
    {enabled && <form className="kx-pet-form" onSubmit={submit}>
      {selectable && <span className="kx-cardmeta" role="status">
        {selected.length} selected{selected.length === PET_PHOTO_LIMIT && " (limit reached)"}
      </span>}
      {selectable && !pet && profiles.length > 0 && <div className="kx-pet-field">
        <label htmlFor={petField}>Pet</label>
        <select id={petField} className="kx-input" value={target} onChange={event => setTarget(event.target.value)}
          disabled={mutation.isPending}>
          <option value="">New pet</option>
          {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
        </select>
      </div>}
      {needsName && <label className="kx-pet-field">
        Pet name
        <input className="kx-input" value={name} onChange={event => setName(event.target.value)}
          required maxLength={100} disabled={mutation.isPending} />
      </label>}
      <div className="kx-chiprow">
        <button className="kx-button primary" disabled={!canSave || mutation.isPending}>
          {mode === "rename" ? "Save name" : pet ? "Remove from pet" : creating ? "Create pet" : "Add to pet"}
        </button>
        <button type="button" className="kx-button" onClick={() => setMode(null)} disabled={mutation.isPending}>Cancel</button>
      </div>
      {mutation.isError && <p role="alert">{mutation.error.message}</p>}
    </form>}
    <UgreenPhotoGallery endpoint={endpoint}
      selection={selectable ? { ids: selected, toggle: togglePhoto, disabled: mutation.isPending } : undefined} />
  </>;
}

export function ugreenPhotoGalleryKey(endpoint: string) {
  return ["ugreen-photo-gallery", endpoint] as const;
}

export function UgreenPhotoGallery({ endpoint, photoAction, selection }: {
  endpoint: string;
  photoAction?: (photo: LightboxPhoto) => ReactNode;
  selection?: { ids: string[]; toggle: (id: string) => void; disabled: boolean };
}) {
  const { openLightbox } = useLightbox();
  const resultsEnd = useRef<HTMLDivElement>(null);
  const { data, isPending, isFetching, isError, isFetchNextPageError, hasNextPage, fetchNextPage, refetch } = useInfiniteQuery({
    queryKey: ugreenPhotoGalleryKey(endpoint),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      const suffix = pageParam ? `${endpoint.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(pageParam)}` : "";
      const response = await fetch(`${BACKEND}/ugreen${endpoint}${suffix}`, { signal });
      if (!response.ok) throw new Error("Photos could not be loaded.");
      return response.json() as Promise<UgreenPhotoPage>;
    },
    getNextPageParam: page => page.next_cursor ?? undefined,
    staleTime: 60_000,
  });
  const photos = useMemo<LightboxPhoto[]>(() => data?.pages.flatMap(page => page.photos.map(photo => ({
    ...photo,
    flickr_url: photo.flickr_url ?? undefined,
    thumb_url: thumbUrl(photo),
  }))) ?? [], [data]);

  useEffect(() => {
    const target = resultsEnd.current;
    if (!target || !hasNextPage || isFetching || isError) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void fetchNextPage({ cancelRefetch: false });
    }, { root: target.closest(".kx-content"), rootMargin: "0px 0px 500px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isError, isFetching]);

  const count = data?.pages[0]?.count;
  return <>
    {count !== undefined && <p className="kx-cardmeta" role="status">
      {fmt.format(count)} {count === 1 ? "photo" : "photos"}
    </p>}
    {isPending && <KxSkeletonGrid count={12} tile={150} />}
    <div className="kx-daygrid" style={{ ["--tile" as string]: "150px" }}>
      {photos.map(photo => {
        const selected = selection?.ids.includes(photo.photo_id);
        const tile = <button key={photo.photo_id} className="kx-tile" aria-label={photo.photo_title || "Photo"}
          aria-pressed={selected} disabled={selection?.disabled}
          onClick={() => selection ? selection.toggle(photo.photo_id) : openLightbox(photo.photo_id, photos)}>
          <OptimizedPhoto photoId={photo.photo_id} video={photo.media_kind === "video"} />
          {selection && <span className="kx-pet-check" aria-hidden="true">{selected ? "✓" : ""}</span>}
        </button>;
        return photoAction ? <div key={photo.photo_id} className="kx-ugreen-correction-tile">
          {tile}
          {photoAction(photo)}
        </div> : tile;
      })}
    </div>
    {isError && <KxErrorBanner detail="Photos could not be loaded." onRetry={() => void (isFetchNextPageError ? fetchNextPage() : refetch())} />}
    {!isPending && !isError && photos.length === 0 && <p className="kx-cardmeta">No photos to show.</p>}
    {hasNextPage && <div ref={resultsEnd} aria-hidden="true" style={{ height: 1 }} />}
  </>;
}
