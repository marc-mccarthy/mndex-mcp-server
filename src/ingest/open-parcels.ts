import { parcelLayerSource } from './parcel-layer.js';

export const SOURCE_ID = 'open-parcels';
export const LAYER_URL = 'https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer/0';
// Anoka, Carver, Dakota, Hennepin, Ramsey, Scott and Washington come fresher from metrogis-parcels.
export const METRO_FIPS = ['27003', '27019', '27037', '27053', '27123', '27139', '27163'] as const;

const layer = parcelLayerSource(
  {
    id: SOURCE_ID,
    layerUrl: LAYER_URL,
    lowerCaseFields: true,
    filter: `co_code NOT IN (${METRO_FIPS.map((fips) => `'${fips}'`).join(',')})`,
    point: 'centroid',
    zeroIsUnknown: ['TAX_YEAR', 'YEAR_BUILT', 'FIN_SQ_FT', 'NUM_UNITS', 'SALE_VALUE'],
  },
  7 * 24,
);

export const ingestOpenParcels = layer.run;
export const toParcelRow = layer.toParcelRow;
export const openParcels = layer.source;
