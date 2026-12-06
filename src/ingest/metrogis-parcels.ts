import { parcelLayerSource } from './parcel-layer.js';

export { OUT_FIELDS, PAGE_ROWS } from './parcel-layer.js';

export const SOURCE_ID = 'metrogis-parcels';
export const LAYER_URL = 'https://arcgis.metc.state.mn.us/data1/rest/services/parcels/Parcel_Points_Aggregate/FeatureServer/0';

const layer = parcelLayerSource(
  { id: SOURCE_ID, layerUrl: LAYER_URL, lowerCaseFields: false, filter: null, point: 'geometry', zeroIsUnknown: [] },
  7 * 24,
);

export const ingestMetrogisParcels = layer.run;
export const toParcelRow = layer.toParcelRow;
export const metrogisParcels = layer.source;
