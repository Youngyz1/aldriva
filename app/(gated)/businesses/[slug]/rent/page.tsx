import { BusinessRentalBookingRoute } from "@/components/businesses/BusinessRentalBookingRoute";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default function BusinessRentalBookingPage(props: Props) {
  return <BusinessRentalBookingRoute {...props} />;
}
