// Made-up beans and brews for the bag → coffee tests.
import type { DatabaseSync } from 'node:sqlite';
import { importBeanConquerorData, type ParsedBean, type ParsedBeanOrigin, type ParsedBrew } from '../../beanconqueror';

export const bean = (id: string, over: Partial<ParsedBean> = {}): ParsedBean => ({
  id, name: id, roaster: 'Acme', roastDate: '2026-03-01', roastType: null, degreeOfRoast: null, customDegreeOfRoast: null,
  blend: null, weightG: 250, cost: 20, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null,
  eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: '2026-03-02T09:00:00.000Z', bcArchived: false,
  frozenGroupId: null, frozenDate: null, unfrozenDate: null, ...over
});

// `at` is BQ wall time, as the parser stores it.
export const brew = (beanId: string, at: string): ParsedBrew => ({
  bcCreatedAt: at, beanId, preparationId: null, millId: null, grindSetting: null, groundCoffeeG: 18, brewTemperature: null,
  beanType: null, grindSpeedRpm: null, grindTime: null, profile: null, preparationTools: null, toolUuids: [],
  temperatureTime: null, brewTime: null, bloomTime: null, firstDripTime: null, waterAmountG: null, coffeeType: null,
  coffeeConcentration: null, rating: null, notes: null, beverageQuantity: null, tdsPercent: null, extractionYieldPercent: null,
  brewRatio: null, beanAgeDays: null, bcArchived: false, water: null, bcUuid: `${beanId}-${at}`
});

export const origin = (beanId: string, over: Partial<ParsedBeanOrigin> = {}): ParsedBeanOrigin => ({
  beanId, componentNumber: 1, country: null, region: null, farm: null, farmer: null, elevation: null, variety: null,
  processing: null, certification: null, harvested: null, percentage: null, ...over
});

export const load = (db: DatabaseSync, beans: ParsedBean[], brews: ParsedBrew[] = [], beanOrigins: ParsedBeanOrigin[] = []) =>
  importBeanConquerorData(db, { beans, brews, beanOrigins, methods: [], grinders: [] });
