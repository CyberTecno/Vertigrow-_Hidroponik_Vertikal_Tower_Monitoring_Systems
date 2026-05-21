"use client";

import { PlantDetailPage } from "@/components/dashboard/plant-detail";

export default function DetailTanamanDynamicPage({
  params,
}: {
  params: { id: string };
}) {
  const boxId = params.id;

  if (!boxId) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface">
        <p className="text-lg text-primary/60">ID tanaman tidak valid.</p>
      </div>
    );
  }

  return <PlantDetailPage boxId={boxId} />;
}

