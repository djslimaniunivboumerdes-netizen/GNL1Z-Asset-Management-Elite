import Gnl1zMap from "@/components/geo/Gnl1zMap";
import "./GeoNavigation.css";

/** Dedicated, full-screen facility map workspace. */
export default function GeoNavigation() {
  return (
    <div className="geo-navigation-page">
      <Gnl1zMap className="geo-navigation-map" />
    </div>
  );
}
