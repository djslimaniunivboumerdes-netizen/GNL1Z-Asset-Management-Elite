/// <reference types="vite/client" />

declare module "*.geojson" {
  import type { FeatureCollection } from "geojson";

  const featureCollection: FeatureCollection;
  export default featureCollection;
}
