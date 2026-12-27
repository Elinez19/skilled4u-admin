"use client";

import * as React from "react";
import { Wrench } from "lucide-react";
import { AdminFormModal } from "@/components/admin/ui/admin-form-modal";
import {
  AdminCreatableSelectField,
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
  cityOptions: string[];
  tradeOptions: string[];
  saving: boolean;
  onSubmit: (values: ArtisanFormValues) => Promise<boolean>;
}

function buildInitialArtisan(
  editingArtisan: ArtisanRow | null,
  categories: CategoryOption[],
  cityOptions: string[]
): ArtisanFormValues {
  if (editingArtisan) {
    const matchedCat =
      categories.find((c) => c.id === editingArtisan.categoryId) ||
      categories.find(
        (c) =>
          c.title.toLowerCase() === (editingArtisan.trade || "").toLowerCase() ||
          c.subServices.some(
            (s) => s.toLowerCase() === (editingArtisan.trade || "").toLowerCase()
          )
      );
    return {
      editingId: editingArtisan.id,
      name: editingArtisan.name,
      email: editingArtisan.email || "",
      phone: editingArtisan.phone,
      city: editingArtisan.city,
      categoryId: matchedCat?.id || "",
      trade: editingArtisan.trade,
      hourlyRateNumeric: String(editingArtisan.hourlyRateNumeric || ""),
    };
  }

  const defaultCategory = categories[0];
  return {
    editingId: null,
    name: "",
    email: "",
    phone: "+234 ",
    city: cityOptions[0] || "",
    categoryId: defaultCategory?.id || "",
    trade: defaultCategory?.subServices[0] || defaultCategory?.title || "",
    hourlyRateNumeric: defaultCategory ? String(defaultCategory.basePrice) : "",
  };
}

/**
 * Single-Action Modal: Add Artisan or Edit Artisan Profile
 * Populates Service Category, Trade/Specialization, and City directly from PostgreSQL.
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
  cityOptions,
  tradeOptions,
  saving,
  onSubmit,
}: ArtisanFormModalProps) {
  const [values, setValues] = React.useState<ArtisanFormValues>(() =>
    buildInitialArtisan(editingArtisan, categories, cityOptions)
  );

  const isEditing = Boolean(editingArtisan);

  const citySelectOptions = React.useMemo(
    () => cityOptions.map((c) => ({ id: c, label: c })),
    [cityOptions]
  );

  const categorySelectOptions = React.useMemo(() => {
    return categories.map((c) => ({ id: c.id, label: c.title }));
  }, [categories]);

  // Trade options dynamically derived from the selected DB category's sub-services + existing DB trades
  const dynamicTradeOptions = React.useMemo(() => {
    const selectedCategory = categories.find((c) => c.id === values.categoryId);
    const ordered = new Set<string>();
    if (selectedCategory) {
      for (const sub of selectedCategory.subServices) {
        if (sub.trim()) ordered.add(sub.trim());
      }
      if (selectedCategory.title.trim()) {
        ordered.add(selectedCategory.title.trim());
      }
    }
    for (const t of tradeOptions) {
      if (t.trim()) ordered.add(t.trim());
    }
    return Array.from(ordered).map((label) => ({ id: label, label }));
  }, [categories, values.categoryId, tradeOptions]);

  const handleCategoryChange = (nextCategoryId: string) => {
    const matched = categories.find((c) => c.id === nextCategoryId);
    setValues((prev) => ({
      ...prev,
      categoryId: nextCategoryId,
      trade: matched
        ? matched.subServices[0] || matched.title
        : prev.trade,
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
          ? "Update profile details, service category, trade, and hourly rate. Use Review KYC for identity & payout verification."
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
        <AdminCreatableSelectField
          label="City / Service Area"
          options={citySelectOptions}
          value={values.city}
          onChange={(city) => setValues((prev) => ({ ...prev, city }))}
          placeholder="Select service area..."
          customOptionLabel="+ Add new city / area..."
          customInputPlaceholder="Enter city or area"
          required
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-surface-frost">
        {categorySelectOptions.length > 0 && (
          <AdminSelectField
            label="Service Category"
            options={categorySelectOptions}
            value={values.categoryId}
            onChange={handleCategoryChange}
            hint="Loaded from Services catalog"
          />
        )}
        <AdminCreatableSelectField
          label="Trade / Specialization"
          options={dynamicTradeOptions}
          value={values.trade}
          onChange={(trade) => setValues((prev) => ({ ...prev, trade }))}
          placeholder="Select specialization..."
          customOptionLabel="+ Enter custom trade..."
          customInputPlaceholder="Enter trade or specialization"
          required
        />
        <AdminTextField
          label="Hourly Rate (NGN)"
          type="number"
          min={1000}
          placeholder="15000"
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
