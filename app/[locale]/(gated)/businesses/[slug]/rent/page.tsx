import { BusinessRentalBookingRoute } from "@/components/businesses/BusinessRentalBookingRoute";

type Props = {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default function LocalizedBusinessRentalBookingPage(props: Props) {
  return <BusinessRentalBookingRoute {...props} />;
}
