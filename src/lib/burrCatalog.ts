// Burr set names from maker, retailer and reference pages, 2026-12-28. Used to guess whether a BQ tool is a burr set.
import { isCatalogFilter, toolKey } from "./filterCatalog";

export interface CatalogBurr {
	brand: string;
	name: string;
	aliases: readonly string[];
	sizes: readonly number[];
}

// A model that reads as a generic word carries its brand in the name (e.g. "LeBrew Sweet").
export const BURR_CATALOG: readonly CatalogBurr[] = [
	{ brand: "SSP", name: "High Uniformity", aliases: ["HU"], sizes: [64,65,80,83,98,102,120] },
	{ brand: "SSP", name: "Multipurpose", aliases: ["MP","MPv2","MP v3","Multi-purpose v2"], sizes: [64,78,83,98] },
	{ brand: "SSP", name: "Brew", aliases: ["Brewing"], sizes: [64,78,80,98,102,120] },
	{ brand: "SSP", name: "Unimodal", aliases: ["Unimodal v1","MPv1"], sizes: [64] },
	{ brand: "SSP", name: "Cast Lab Sweet", aliases: ["Lab Sweet","Cast","Cast V2","CV2","LS"], sizes: [64,83,98] },
	{ brand: "SSP", name: "Low Uniformity", aliases: ["LU"], sizes: [80,98,102] },
	{ brand: "SSP", name: "Ultra Low Fines", aliases: ["ULF"], sizes: [98] },
	{ brand: "SSP", name: "Brew Purpose", aliases: ["BP"], sizes: [83] },
	{ brand: "Mazzer", name: "33M", aliases: ["T33M","T033M"], sizes: [64] },
	{ brand: "Mazzer", name: "33T", aliases: ["T33T","T033T"], sizes: [] },
	{ brand: "Mazzer", name: "189D", aliases: [], sizes: [64] },
	{ brand: "Mazzer", name: "233M", aliases: ["T233M"], sizes: [64] },
	{ brand: "Mazzer", name: "I200D", aliases: [], sizes: [] },
	{ brand: "Mazzer", name: "151A", aliases: ["T151A"], sizes: [83] },
	{ brand: "Mazzer", name: "151B", aliases: ["T151B","k151B"], sizes: [83] },
	{ brand: "Mazzer", name: "k151F", aliases: ["151F"], sizes: [83] },
	{ brand: "Mazzer", name: "k151G", aliases: ["151G"], sizes: [] },
	{ brand: "Mazzer", name: "k151I", aliases: ["151I"], sizes: [] },
	{ brand: "Gorilla Gear", name: "Black Flat", aliases: ["Gorilla Gear Black","Gorilla Black"], sizes: [64] },
	{ brand: "Gorilla Gear", name: "RoBlack", aliases: [], sizes: [63] },
	{ brand: "Ditting", name: "Lab Sweet", aliases: ["Cast Lab Sweet"], sizes: [80] },
	{ brand: "Ditting", name: "804 Special Steel", aliases: [], sizes: [80] },
	{ brand: "Etzinger", name: "etzMAX Filter Cone Kit", aliases: ["etzMAX Filter Cone"], sizes: [] },
	{ brand: "LeBrew", name: "LeBrew Sweet", aliases: ["HyperBurr Sweet"], sizes: [64,83,98] },
	{ brand: "LeBrew", name: "LeBrew Espresso", aliases: [], sizes: [64,65,75,83,98] },
	{ brand: "LeBrew", name: "HyperBurr Filter", aliases: ["LeBrew Filter"], sizes: [64,78,98,120] },
	{ brand: "Option-O", name: "Mizen", aliases: [], sizes: [64,65,80,98,102] },
	{ brand: "Weber", name: "EG-1 Core", aliases: ["Weber Core"], sizes: [80] },
	{ brand: "Weber", name: "EG-1 Ultra", aliases: ["DB-2 Ultra"], sizes: [80] },
	{ brand: "Weber", name: "Weber Base", aliases: [], sizes: [80] },
	{ brand: "Baliou", name: "Baliou Ghost", aliases: [], sizes: [98] },
];

// Bare names that could be something else: like any name of 3 characters or fewer, they need the brand or one of their sizes.
const ORDINARY = new Set(
	["brew", "brewing", "cast", "multipurpose", "unimodal", "black flat"].map(toolKey),
);

// A number from 38 to 120 (burr diameters) with optional "mm"; a gram dose is not a size.
const SIZE = /(?<![a-z\d.])(3[89]|[4-9]\d|1[01]\d|120)(?!\d|\.\d)(\s*mm)?(?!\s*g(r|rams?)?(?![a-z]))/i;

const burrKey = (s: string) => toolKey(s.replace(/\b(burrs?|set)\b/gi, " "));

const branded = new Set<string>();
// key -> null when the name stands alone, else the sizes that can vouch for it without the brand
const bare = new Map<string, Set<number> | null>();
for (const b of BURR_CATALOG) {
	for (const n of [b.name, ...b.aliases]) {
		const key = burrKey(n);
		branded.add(burrKey(`${b.brand} ${n}`));
		const weak = key.length <= 3 || ORDINARY.has(key);
		bare.set(key, weak ? new Set([...(bare.get(key) ?? []), ...b.sizes]) : null);
	}
}

export function isCatalogBurr(name: string): boolean {
	// toolKey drops a trailing " filters", so rule those names out first
	if (isCatalogFilter(name) || /\bfilters\s*$/i.test(name)) return false;
	const size = SIZE.exec(name)?.[1];
	const key = burrKey(name.replace(SIZE, " ").replace(/[()]/g, " "));
	if (branded.has(key)) return true;
	const sizes = bare.get(key);
	return sizes === null || (size !== undefined && sizes?.has(Number(size)) === true);
}

// A burr brush or cleaner is not a set.
export function hasBurrWord(name: string): boolean {
	return /\b(burrs?|ssp)\b/i.test(name) && !/\b(brush(es)?|clean(ers?|ing)?)\b/i.test(name);
}
