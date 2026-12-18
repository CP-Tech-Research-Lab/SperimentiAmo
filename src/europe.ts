// Map projection matching public/europe.svg (Natural Earth 1:50m outlines, public domain; Mercator). See README.
export const MAP_W = 640, MAP_H = 642;
const LON0 = -11.5, LAT1 = 62.5, K = 862.8070326675926;
const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
export const mapXY = (lat: number, lon: number): [number, number] => [((lon - LON0) * Math.PI / 180) * K, (merc(LAT1) - merc(lat)) * K];
