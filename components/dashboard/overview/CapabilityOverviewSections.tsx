/**
 * components/dashboard/overview/CapabilityOverviewSections.tsx
 *
 * Capability-composed overview section registry.
 * Maps enabled business capabilities to priority-ordered overview sections.
 * docs/design/dashboard-overview/01-overview-anatomy.md and 03.
 */

import React from "react";
import type { Capability } from "@/lib/business-taxonomy";
import { ModuleSection } from "./ModuleSection";
import { BookingsSection } from "./modules/BookingsSection";
import { ServicesSection } from "./modules/ServicesSection";
import { OrdersMenuSection } from "./modules/OrdersMenuSection";
import { ProductsSection } from "./modules/ProductsSection";
import { EventsSection } from "./modules/EventsSection";
import { FundraisingSection } from "./modules/FundraisingSection";
import { ReviewsSection } from "./modules/ReviewsSection";

export interface CapabilityOverviewSectionsProps {
  organizerId: string;
  capabilities: readonly Capability[];
  fromIso: string;
  toIso: string;
  timezone: string;
  canManage?: boolean;
}

export function CapabilityOverviewSections({
  organizerId,
  capabilities,
  fromIso,
  toIso,
  timezone,
  canManage = true,
}: CapabilityOverviewSectionsProps) {
  const caps = new Set(capabilities || []);

  const hasOrdersOrMenu =
    caps.has("ORDERS") || caps.has("ONLINE_ORDERING") || caps.has("MENU");
  const hasBookings = caps.has("BOOKINGS") || caps.has("APPOINTMENTS");
  const hasServices = caps.has("SERVICES");
  const hasProducts = caps.has("PRODUCTS");
  const hasEvents = caps.has("EVENTS");
  const hasFundraising = caps.has("FUNDRAISING");
  const hasReviews = caps.has("REVIEWS") || caps.has("CUSTOMERS");

  return (
    <div className="space-y-8">
      {/* 1. Orders & Kitchen (Live Operations) */}
      {hasOrdersOrMenu && (
        <ModuleSection
          key="orders_menu"
          errorTitle="Could not load Orders section"
        >
          <OrdersMenuSection
            organizerId={organizerId}
            fromIso={fromIso}
            toIso={toIso}
            canManage={canManage}
          />
        </ModuleSection>
      )}

      {/* 2. Bookings & Appointments */}
      {hasBookings && (
        <ModuleSection
          key="bookings"
          errorTitle="Could not load Bookings section"
        >
          <BookingsSection
            organizerId={organizerId}
            fromIso={fromIso}
            toIso={toIso}
            timezone={timezone}
            canManage={canManage}
          />
        </ModuleSection>
      )}

      {/* 3. Services & Offerings Catalog */}
      {hasServices && (
        <ModuleSection
          key="services"
          errorTitle="Could not load Services section"
        >
          <ServicesSection
            organizerId={organizerId}
            canManage={canManage}
          />
        </ModuleSection>
      )}

      {/* 4. Products & Inventory */}
      {hasProducts && (
        <ModuleSection
          key="products"
          errorTitle="Could not load Products section"
        >
          <ProductsSection
            organizerId={organizerId}
            canManage={canManage}
          />
        </ModuleSection>
      )}

      {/* 5. Events & Ticketing */}
      {hasEvents && (
        <ModuleSection
          key="events"
          errorTitle="Could not load Events section"
        >
          <EventsSection
            organizerId={organizerId}
            canManage={canManage}
          />
        </ModuleSection>
      )}

      {/* 6. Fundraising & Campaigns */}
      {hasFundraising && (
        <ModuleSection
          key="fundraising"
          errorTitle="Could not load Fundraising section"
        >
          <FundraisingSection
            organizerId={organizerId}
            canManage={canManage}
          />
        </ModuleSection>
      )}

      {/* 7. Reviews & Social Proof */}
      {hasReviews && (
        <ModuleSection
          key="reviews"
          errorTitle="Could not load Reviews section"
        >
          <ReviewsSection
            organizerId={organizerId}
            canManage={canManage}
          />
        </ModuleSection>
      )}
    </div>
  );
}
