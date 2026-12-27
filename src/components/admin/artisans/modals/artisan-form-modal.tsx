"use client";

import * as React from "react";
import { Wrench } from "lucide-react";
import { AdminFormModal } from "@/components/admin/ui/admin-form-modal";
import {
  AdminSelectField,
  AdminTextField,
} from "@/components/admin/ui/admin-form-controls";
import type { ArtisanRow } from "@/db/schema";
import type { ArtisanFormValues, CategoryOption } from "../types";

export interface ArtisanFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingArtisan: ArtisanRow | null;
  categories: CategoryOption[];
  saving: boolean;
  onSubmit: (values: ArtisanFormValues) => Promise<boolean>;
}

function buildInitialArtisan(
  editingArtisan: ArtisanRow | null,
  categories: CategoryOption[]
): ArtisanFormValues {
  if (editingArtisan) {
    const matchedCat =
      categories.find((c) => c.id === editingArtisan.categoryId) ||
      categories.find(
        (c) =>
          c.title.toLowerCase() === (editingArtisan.trade || "").toLowerCase()
      );
    return {
      editingId: editingArtisan.id,
      name: editingArtisan.name,
      email: editingArtisan.email || "",
      phone: editingArtisan.phone,
      city: editingArtisan.city,
      categoryId: matchedCat?.id || "",
      trade: editingArtisan.trade,
      hourlyRateNumeric: String(editingArtisan.hourlyRateNumeric || 15000),
    };
  }

  const defaultCategory = categories[0];
  return {
    editingId: null,
    name: "",
    email: "",
    phone: "+234 ",
    city: "Abuja (Wuse II)",
    categoryId: defaultCategory?.id || "",
    trade: defaultCategory?.title || "",
    hourlyRateNumeric: String(defaultCategory?.basePrice || 15000),
  };
}

/**
 * Single-Action Modal: Add Artisan or Edit Artisan Profile
 * Connects artisans directly to real Service Categories from the database.
 */
export function ArtisanFormModal(props: ArtisanFormModalProps) {
  const formKey = props.open
    ? `art-${props.editingArtisan?.id ?? "new"}`
    : "closed";

  return <ArtisanFormModalInner key={formKey} {...props} />;
}

function ArtisanFormModalInner({
  open,
  onOpenChange,
  editingArtisan,
  categories,
  saving,
  onSubmit,
}: ArtisanFormModalProps) {
  const [values, setValues] = React.useState<ArtisanFormValues>(() =>
    buildInitialArtisan(editingArtisan, categories)
  );

  const isEditing = Boolean(editingArtisan);

  const categoryOptions = React.useMemo(() => {
    const base = categories.map((c) => ({ id: c.id, label: c.title }));
    return [{ id: "", label: "Custom Trade (Enter Manually)" }, ...base];
  }, [categories]);

  const handleCategoryChange = (nextCategoryId: string) => {
    const matched = categories.find((c) => c.id === nextCategoryId);
    setValues((prev) => ({
      ...prev,
      categoryId: nextCategoryId,
      trade: matched ? matched.title : prev.trade,
      hourlyRateNumeric:
        matched && !isEditing
          ? String(matched.basePrice)
          : prev.hourlyRateNumeric,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSubmit(values);
    if (ok) {
      onOpenChange(false);
    }
  };

  return (
    <AdminFormModal
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Artisans"
      title={isEditing ? "Edit Artisan Profile" : "Add New Artisan"}
      description={
        isEditing
          ? "Update profile details, trade category, and hourly rate. Use Review KYC for identity & payout verification."
          : "Register a tradesperson and link them to a service category. New artisans start as Pending KYC until verified."
      }
      icon={<Wrench className="h-5 w-5" />}
      submitLabel={isEditing ? "Save Changes" : "Add Artisan"}
      saving={saving}
      size="lg"
      onSubmit={handleSubmit}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <AdminTextField
          label="Full Legal Name"
          placeholder="e.g. Emeka Okafor"
          value={values.name}
          onChange={(e) =>
            setValues((prev) => ({ ...prev, name: e.target.value }))
          }
          required
        />
        <AdminTextField
          label="Email Address"
          type="email"
          placeholder="emeka@example.com"
          value={values.email}
          onChange={(e) =>
            setValues((prev) => ({ ...prev, email: e.target.value }))
          }
          required
        />
        <AdminTextField
          label="Phone Number"
          placeholder="+234 803 000 0000"
          value={values.phone}
          onChange={(e) =>
            setValues((prev) => ({ ...prev, phone: e.target.value }))
          }
          required
        />
        <AdminTextField
          label="City / Service Area"
          placeholder="e.g. Lagos (Lekki Phase 1)"
          value={values.city}
          onChange={(e) =>
            setValues((prev) => ({ ...prev, city: e.target.value }))
          }
          required
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-surface-frost">
        <AdminSelectField
          label="Service Category"
          options={categoryOptions}
          value={values.categoryId}
          onChange={handleCategoryChange}
          hint="Connects artisan to Services & Bookings"
        />
        <AdminTextField
          label="Trade / Specialization"
          placeholder="e.g. Electrical & Inverter Repair"
          value={values.trade}
          onChange={(e) =>
            setValues((prev) => ({ ...prev, trade: e.target.value }))
          }
          required
        />
        <AdminTextField
          label="Hourly Rate (NGN)"
          type="number"
          min={1000}
          value={values.hourlyRateNumeric}
          onChange={(e) =>
            setValues((prev) => ({
              ...prev,
              hourlyRateNumeric: e.target.value,
            }))
          }
          required
        />
      </div>
    </AdminFormModal>
  );
}
