// Photos of cities and subjects, from Wikipedia. It has a freely licensed one for nearly any place or thing.

import { fetchPublic } from "./fetcher.ts";

export type Picture = { imageUrl: string; isWide: boolean; /** Names the photographer and the licence. */ creditPage: string };

const WIDTHS = { tile: 960, city: 1920 };
const WIDE = 1.3; // width divided by height
const found = new Map<string, Promise<Picture | undefined>>();

/** The main photo of an English Wikipedia article. Undefined if there is no article, or only a logo or a drawing. */
export function findPicture(article: string, use: keyof typeof WIDTHS = "tile"): Promise<Picture | undefined> {
  const key = `${use} ${article}`;
  let picture = found.get(key);
  if (!picture) {
    picture = lookUp(article, WIDTHS[use]);
    picture.catch(() => found.delete(key)); // try again next time
    found.set(key, picture);
  }
  return picture;
}

/** The first of these articles with a photo that fits the wide header, or else the first with any photo. */
export async function chooseHeader(articles: string[]): Promise<string | undefined> {
  const pictures = await Promise.all(articles.map((article) => findPicture(article, "city").catch(() => undefined)));
  return articles.find((_, index) => pictures[index]?.isWide) ?? articles.find((_, index) => pictures[index]);
}

async function lookUp(article: string, width: number): Promise<Picture | undefined> {
  const query = new URLSearchParams({
    action: "query", titles: article.replaceAll("|", " "), redirects: "1", prop: "pageimages", piprop: "thumbnail|name",
    pilicense: "free", pithumbsize: String(width), format: "json", formatversion: "2",
  });
  const { data } = await fetchPublic(`https://en.wikipedia.org/w/api.php?${query}`);
  const page = (data as any).query?.pages?.[0];
  if (!page?.thumbnail || !/\.(jpe?g|png|webp)$/i.test(page.pageimage)) return undefined;
  return {
    imageUrl: page.thumbnail.source,
    isWide: page.thumbnail.width >= page.thumbnail.height * WIDE,
    creditPage: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(page.pageimage)}`,
  };
}
