import { describe, expect, it } from "vitest";
import { hasBurrWord, isCatalogBurr } from "./burrCatalog";
import { FILTER_CATALOG } from "./filterCatalog";

describe("burrCatalog", () => {
	it.each(["SSP 98 HU", "98mm HU", "ssp-64 mp", "64 MP burrs", "SSP Multipurpose 64mm", "SSP 102 Brew"])(
		"%s is a burr",
		(n) => expect(isCatalogBurr(n)).toBe(true),
	);

	it.each(["HU", "MP", "Brew", "18g VST", "18g", "VST 20g", "58mm IMS basket", "Pullman 876", "58mm puck screen", "49", ""])(
		"%s is not",
		(n) => expect(isCatalogBurr(n)).toBe(false),
	);

	it.each(["Mazzer 33M", "64mm 33M", "SSP Lab Sweet burr set", "Gorilla Gear Black"])("%s is a burr", (n) =>
		expect(isCatalogBurr(n)).toBe(true),
	);

	it.each(["33M", "SSP", "64mm", "18 g HU", "18 grams HU", "58mm Black", "SSP HU tamper"])("%s is not", (n) =>
		expect(isCatalogBurr(n)).toBe(false),
	);

	it.each(["58mm Brew", "54mm Cast", "58mm HU"])("%s is not: no entry of that name has the size", (n) =>
		expect(isCatalogBurr(n)).toBe(false),
	);

	it.each(["98mm HU", "64 MP burrs", "SSP 58 Brew"])("%s is a burr: listed size, or the brand", (n) =>
		expect(isCatalogBurr(n)).toBe(true),
	);

	it.each(["64mm MP filters", "SSP Brew filters", "SSP HU Filters "])("%s is not: it says filters", (n) =>
		expect(isCatalogBurr(n)).toBe(false),
	);

	it.each(["HyperBurr Filter", "SSP HU (64mm)", "SSP (64mm) MP"])("%s is a burr: filter model or parentheses", (n) =>
		expect(isCatalogBurr(n)).toBe(true),
	);

	it("no filter-catalog name or alias is a burr", () => {
		const names = FILTER_CATALOG.flatMap((f) => [f.name, ...f.aliases].flatMap((n) => [n, `${f.brand} ${n}`]));
		expect(names.filter(isCatalogBurr)).toEqual([]);
	});

	it("burr words are whole words", () => {
		expect(["Burr set A", "my burrs", "ssp new"].every(hasBurrWord)).toBe(true);
		expect(["Burrito", "Crossspin"].some(hasBurrWord)).toBe(false);
	});

	it("a burr brush or cleaner is not a burr set", () => {
		expect(["Burr brush", "SSP brushes", "burr cleaner", "Burr Cleaning tablets", "clean burrs", "Burr cleaners"].filter(hasBurrWord)).toEqual([]);
		expect(["Brushed steel burrs", "Cleancut burr"].every(hasBurrWord)).toBe(true);
	});
});
