import { ForSaleScreen } from "@/components/listings/for-sale-screen";

/**
 * `/for-sale`.
 *
 * Not a path `parseChatIdFromPathname` matches, so it classifies as
 * `passthrough` and ChatRouteHost renders it directly.
 */
export default function ForSalePageRoute() {
  return <ForSaleScreen />;
}
