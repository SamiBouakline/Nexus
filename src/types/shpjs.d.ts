declare module 'shpjs' {
  interface GeoJsonFeatureCollection {
    type: 'FeatureCollection';
    features: unknown[];
  }
  type GeoJsonOutput = GeoJsonFeatureCollection | GeoJsonFeatureCollection[];
  function shpjs(data: ArrayBuffer | ArrayBufferView): Promise<GeoJsonOutput>;
  export default shpjs;
}
