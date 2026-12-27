"use client";

import * as React from "react";
import { Layers } from "lucide-react";
import { AdminFormModal } from "@/components/admin/ui/admin-form-modal";
import {
  AdminSelectField,
  AdminTextareaField,
  AdminTextField,
} from "@/components/admin/ui/admin-form-controls";
import type { CategoryRow } from "@/db/schema";
import { VISIBILITY_OPTIONS } from "../constants";
import type { ServiceFormValues, VisibilityStatus } from "../types";

export interface ServiceFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingCategory: CategoryRow | null;
  saving: boolean;
  onSubmit: (values: ServiceFormValues) => Promise<boolean>;
}

function buildInitialService(editing: CategoryRow | null): ServiceFormValues {
  if (editing) {
    return {
      editingId: editing.id,
      title: editing.title,
      description: editing.description || "",
      basePrice: String(editing.basePrice),
      subServices: (editing.subServices || []).join(", "),
      visibility: editing.isActive ? "active" : "hidden",
    };
  }
  return {
    editingId: null,
    title: "",
    description: "",
    basePrice: "",
    subServices: "",
    visibility: "active",
  };
}

/**
 * Single-Action Modal: Add or Edit a Marketplace Service Category
 */
export function ServiceFormModal(props: ServiceFormModalProps) {
  const formKey = props.open
    ? `svc-${props.editingCategory?.id ?? "new"}`
    : "closed";
  return <ServiceFormModalInner key={formKey} {...props} />;
}

function ServiceFormModalInner({
  open,
  onOpenChange,
  editingCategory,
  saving,
  onSubmit,
}: ServiceFormModalProps) {
  const [values, setValues] = React.useState<ServiceFormValues>(() =>
    buildInitialService(editingCategory)
  );

  const isEditing = Boolean(editingCategory);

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
      eyebrow="Services Catalog"
      title={isEditing ? "Edit Service Category" : "Add New Service Category"}
      description={
        isEditing
          ? "Update the service title, starting price, visibility, or bookable sub-services."
          : "Create a trade category that customers can book and artisans can specialize in."
      }
      icon={<Layers className="h-5 w-5" />}
      submitLabel={isEditing ? "Save Changes" : "Add Service Category"}
      saving={saving}
      size="lg"
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <AdminTextField
            label="Service Category Title"
            placeholder="e.g. Electrical & Inverter Services"
            value={values.title}
            onChange={(e) =>
              setValues((prev) => ({ ...prev, title: e.target.value }))
            }
            required
          />
          <AdminTextField
            label="Starting Base Price (NGN)"
            type="number"
            min={1000}
            placeholder="e.g. 15000"
            value={values.basePrice}
            onChange={(e) =>
              setValues((prev) => ({ ...prev, basePrice: e.target.value }))
            }
            required
          />
        </div>

        <AdminTextareaField
          label="Short Description"
          placeholder="Describe what customers can book under this trade..."
          value={values.description}
          onChange={(e) =>
            setValues((prev) => ({ ...prev, description: e.target.value }))
          }
          rows={2}
          required
        />

        <AdminTextareaField
          label="Bookable Sub-Services (Comma-separated)"
          placeholder="e.g. Leak Repair, Pipe Installation, Water Heater Servicing"
          value={values.subServices}
          onChange={(e) =>
            setValues((prev) => ({ ...prev, subServices: e.target.value }))
          }
          hint="These sub-services populate the Trade & Booking dropdowns automatically."
          rows={2}
          required
        />

        <div className="pt-2 border-t border-surface-frost">
          <AdminSelectField<VisibilityStatus>
            label="Marketplace Visibility"
            options={VISIBILITY_OPTIONS}
            value={values.visibility}
            onChange={(visibility) =>
              setValues((prev) => ({ ...prev, visibility }))
            }
            hint="Active services appear in the customer booking app immediately."
          />
        </div>
      </div>
    </AdminFormModal>
  );
}
