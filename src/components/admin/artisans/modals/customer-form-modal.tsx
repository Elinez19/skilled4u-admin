"use client";

import * as React from "react";
import { UserPlus, UserRoundPen } from "lucide-react";
import { AdminFormModal } from "@/components/admin/ui/admin-form-modal";
import {
  AdminSelectField,
  AdminTextField,
} from "@/components/admin/ui/admin-form-controls";
import { CUSTOMER_STATUS_OPTIONS } from "../constants";
import type {
  CustomerAccountStatus,
  CustomerFormValues,
  CustomerRecord,
} from "../types";

export interface CustomerFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingCustomer: CustomerRecord | null;
  saving: boolean;
  onSubmit: (values: CustomerFormValues) => Promise<boolean>;
}

function buildInitialCustomer(
  editingCustomer: CustomerRecord | null
): CustomerFormValues {
  if (editingCustomer) {
    return {
      editingId: editingCustomer.id,
      name: editingCustomer.name,
      email: editingCustomer.email,
      phone: editingCustomer.phone,
      city: editingCustomer.city,
      status: editingCustomer.status,
    };
  }
  return {
    editingId: null,
    name: "",
    email: "",
    phone: "+234 ",
    city: "Abuja (Wuse II)",
    status: "active",
  };
}

/**
 * Single-Action Modal: Add Customer or Edit Customer Profile
 */
export function CustomerFormModal({
  open,
  onOpenChange,
  editingCustomer,
  saving,
  onSubmit,
}: CustomerFormModalProps) {
  const formKey = open ? `cust-${editingCustomer?.id ?? "new"}` : "closed";

  return (
    <CustomerFormModalInner
      key={formKey}
      open={open}
      onOpenChange={onOpenChange}
      editingCustomer={editingCustomer}
      saving={saving}
      onSubmit={onSubmit}
    />
  );
}

function CustomerFormModalInner({
  open,
  onOpenChange,
  editingCustomer,
  saving,
  onSubmit,
}: CustomerFormModalProps) {
  const [values, setValues] = React.useState<CustomerFormValues>(() =>
    buildInitialCustomer(editingCustomer)
  );

  const isEditing = Boolean(editingCustomer);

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
      eyebrow="Customers"
      title={isEditing ? "Edit Customer Profile" : "Add New Customer"}
      description={
        isEditing
          ? "Update contact details, location, or account status for this customer."
          : "Register a customer who can request and book verified artisans."
      }
      icon={
        isEditing ? (
          <UserRoundPen className="h-5 w-5" />
        ) : (
          <UserPlus className="h-5 w-5" />
        )
      }
      submitLabel={isEditing ? "Save Changes" : "Add Customer"}
      saving={saving}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <AdminTextField
            label="Full Name"
            placeholder="e.g. Amina Bello"
            value={values.name}
            onChange={(e) =>
              setValues((prev) => ({ ...prev, name: e.target.value }))
            }
            required
          />
          <AdminTextField
            label="Email Address"
            type="email"
            placeholder="amina@example.com"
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
            placeholder="e.g. Abuja (Wuse II)"
            value={values.city}
            onChange={(e) =>
              setValues((prev) => ({ ...prev, city: e.target.value }))
            }
            required
          />
        </div>

        {isEditing && (
          <div className="pt-3 border-t border-surface-frost">
            <AdminSelectField<CustomerAccountStatus>
              label="Account Status"
              options={CUSTOMER_STATUS_OPTIONS}
              value={values.status}
              onChange={(st) =>
                setValues((prev) => ({ ...prev, status: st }))
              }
              hint="Choose whether this customer can actively book services or is suspended."
            />
          </div>
        )}
      </div>
    </AdminFormModal>
  );
}
