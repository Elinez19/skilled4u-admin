"use client";

import * as React from "react";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { AdminFormModal } from "@/components/admin/ui/admin-form-modal";
import {
  AdminCreatableSelectField,
  AdminSelectField,
  AdminTextField,
} from "@/components/admin/ui/admin-form-controls";
import { ADMIN_SCOPE_OPTIONS, ADMIN_STATUS_OPTIONS } from "../constants";
import type {
  AdminAccountStatus,
  AdminFormValues,
  AdminRecord,
  AdminScopeOption,
} from "../types";

export interface AdminFormModalComponentProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingAdmin: AdminRecord | null;
  roleTitleOptions: string[];
  saving: boolean;
  onSubmit: (values: AdminFormValues) => Promise<boolean>;
}

function buildInitialAdmin(
  editingAdmin: AdminRecord | null,
  roleTitleOptions: string[]
): AdminFormValues {
  if (editingAdmin) {
    return {
      editingId: editingAdmin.id,
      name: editingAdmin.name,
      email: editingAdmin.email,
      phone: editingAdmin.phone || "+234 ",
      password: "",
      roleTitle: editingAdmin.roleTitle,
      permissions: editingAdmin.permissions,
      adminScope: editingAdmin.adminScope,
      status: editingAdmin.status,
    };
  }
  return {
    editingId: null,
    name: "",
    email: "",
    phone: "+234 ",
    password: "",
    roleTitle: roleTitleOptions[0] || "",
    permissions: "",
    adminScope: "dispatch_support",
    status: "verified",
  };
}

/**
 * Single-Action Modal: Add Administrator or Edit Administrator Details
 */
export function AdminTeamFormModal(props: AdminFormModalComponentProps) {
  const formKey = props.open
    ? `adm-${props.editingAdmin?.id ?? "new"}`
    : "closed";

  return <AdminTeamFormModalInner key={formKey} {...props} />;
}

function AdminTeamFormModalInner({
  open,
  onOpenChange,
  editingAdmin,
  roleTitleOptions,
  saving,
  onSubmit,
}: AdminFormModalComponentProps) {
  const [values, setValues] = React.useState<AdminFormValues>(() =>
    buildInitialAdmin(editingAdmin, roleTitleOptions)
  );
  const [showPassword, setShowPassword] = React.useState(false);

  const isEditing = Boolean(editingAdmin);

  const roleSelectOptions = React.useMemo(
    () => roleTitleOptions.map((r) => ({ id: r, label: r })),
    [roleTitleOptions]
  );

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
      eyebrow="Admin Team"
      title={isEditing ? "Edit Administrator" : "Add New Administrator"}
      description={
        isEditing
          ? "Update contact details, role title, access level, or account status."
          : "Grant portal access to an internal team member. A welcome email with credentials will be sent."
      }
      icon={<ShieldCheck className="h-5 w-5" />}
      submitLabel={isEditing ? "Save Changes" : "Add Administrator"}
      saving={saving}
      size="lg"
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <AdminTextField
            label="Full Name"
            placeholder="e.g. Funke Oladipo"
            value={values.name}
            onChange={(e) =>
              setValues((prev) => ({ ...prev, name: e.target.value }))
            }
            required
          />
          <AdminTextField
            label="Email Address"
            type="email"
            placeholder="funke@skilled4u.ng"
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
            label="Job Title"
            options={roleSelectOptions}
            value={values.roleTitle}
            onChange={(roleTitle) =>
              setValues((prev) => ({ ...prev, roleTitle }))
            }
            placeholder="Select job title..."
            customOptionLabel="+ Enter new job title..."
            customInputPlaceholder="Enter job title"
            required
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-surface-frost">
          <AdminSelectField<AdminScopeOption>
            label="Access Level"
            options={ADMIN_SCOPE_OPTIONS}
            value={values.adminScope}
            onChange={(scope) =>
              setValues((prev) => ({ ...prev, adminScope: scope }))
            }
            className={isEditing ? undefined : "sm:col-span-2"}
          />

          {isEditing && (
            <AdminSelectField<AdminAccountStatus>
              label="Account Status"
              options={ADMIN_STATUS_OPTIONS}
              value={values.status}
              onChange={(status) =>
                setValues((prev) => ({ ...prev, status }))
              }
            />
          )}
        </div>

        <AdminTextField
          label={
            isEditing
              ? "New Password (Optional)"
              : "Temporary Password (Optional)"
          }
          type={showPassword ? "text" : "password"}
          placeholder={
            isEditing
              ? "Leave blank to keep current password"
              : "Leave blank to auto-generate (min 8 chars)"
          }
          value={values.password}
          onChange={(e) =>
            setValues((prev) => ({ ...prev, password: e.target.value }))
          }
          trailingIcon={
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              className="p-1 text-ink-muted hover:text-brand-900 cursor-pointer"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          }
        />
      </div>
    </AdminFormModal>
  );
}
