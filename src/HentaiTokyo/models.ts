/* SPDX-License-Identifier: GPL-3.0-or-later */
import type { Tag } from "@paperback/types";

export const CATEGORY_OPTIONS: Tag[] = [
  { id: "all", title: "Todas as Categorias" },
  { id: "hentai", title: "Mangás Hentai" },
  { id: "comics", title: "HQ Hentai" },
  { id: "hentai-3d", title: "3D Hentai" },
  { id: "doujinshi", title: "Doujinshi" },
  { id: "one-shot", title: "One-Shot" },
  { id: "colorido", title: "Colorido" },
  { id: "futanari", title: "Futanari" },
  { id: "milf", title: "MILF" },
  { id: "incesto", title: "Incesto" },
  { id: "sem-censura", title: "Sem Censura" },
  { id: "yuri", title: "Yuri" },
  { id: "tentaculos", title: "Tentáculos" },
];

export type HentaiTokyoSearchMetadata = {
  category?: string;
};
