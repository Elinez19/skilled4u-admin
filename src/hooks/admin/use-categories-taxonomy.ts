"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import type { CategoryRow } from "@/db/schema";
import { buildInitialServices } from "@/components/admin/categories/constants";
import type {
  BookableServiceRecord,
  CategoryFormData,
  ServiceFormValues,
} from "@/components/admin/categories/types";

export interface CategoryActionResult {
  ok: boolean;
  message: string;
}

export interface UseCategoriesTaxonomyReturn {
  items: CategoryRow[];
  setItems: React.Dispatch<React.SetStateAction<CategoryRow[]>>;
  services: BookableServiceRecord[];
  setServices: React.Dispatch<React.SetStateAction<BookableServiceRecord[]>>;
  saving: boolean;
  savedBanner: string | null;
  notifySaved: (msg: string) => void;
  saveCategory: (values: ServiceFormValues) => Promise<CategoryActionResult>;
  saveCategoryOrService: (formData: CategoryFormData) => Promise<boolean>;
  toggleCategoryActive: (cat: CategoryRow) => Promise<CategoryActionResult>;
  deleteCategory: (id: string, onDeleted?: () => void) => Promise<CategoryActionResult>;
  toggleServiceStatus: (id: string) => Promise<CategoryActionResult>;
  deleteService: (id: string, onDeleted?: () => void) => Promise<CategoryActionResult>;
  batchToggleCategoryActive: (
    ids: string[],
    nextActive: boolean
  ) => Promise<CategoryActionResult>;
  batchDeleteCategories: (ids: string[]) => Promise<CategoryActionResult>;
  batchDeleteServices: (ids: string[]) => Promise<CategoryActionResult>;
}

export function useCategoriesTaxonomy(
  initialCategories: CategoryRow[]
): UseCategoriesTaxonomyReturn {
  const router = useRouter();
  const [items, setItems] = useState<CategoryRow[]>(initialCategories);
  const [services, setServices] = useState<BookableServiceRecord[]>(() =>
    buildInitialServices(initialCategories)
  );
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const notifySaved = useCallback((msg: string) => {
    setSavedBanner(msg);
    setTimeout(() => setSavedBanner(null), 3500);
  }, []);

  const saveCategoryOrService = useCallback(
    async (formData: CategoryFormData): Promise<boolean> => {
      setSaving(true);
      try {
        if (formData.formMode === "category") {
          const parsedSubs = formData.subServices
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          const isActive = formData.categoryVisibility === "active";

          if (formData.editingId) {
            const res = await fetch("/api/v1/categories", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                id: formData.editingId,
                title: formData.title,
                description: formData.description,
                basePrice: Number(formData.basePrice),
                subServices: parsedSubs,
                isActive,
              }),
            });
            if (res.ok) {
              const { data } = await res.json();
              setItems((prev) =>
                prev.map((c) => (c.id === formData.editingId ? data : c))
              );
              router.refresh();
            } else {
              setItems((prev) =>
                prev.map((c) =>
                  c.id === formData.editingId
                    ? {
                        ...c,
                        title: formData.title,
                        description: formData.description,
                        basePrice: Number(formData.basePrice),
                        subServices: parsedSubs,
                        isActive,
                      }
                    : c
                )
              );
            }
            notifySaved(`Updated category "${formData.title}"`);
            return true;
          } else {
            const res = await fetch("/api/v1/categories", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                title: formData.title,
                description: formData.description,
                basePrice: Number(formData.basePrice),
                subServices: parsedSubs,
                isPopular: true,
                isActive,
              }),
            });
            if (res.ok) {
              const { data } = await res.json();
              setItems((prev) => [...prev, data]);
              const newServices: BookableServiceRecord[] = parsedSubs.map(
                (sub, idx) => ({
                  id: `srv_${data.id}_${idx}_${Date.now()}`,
                  title: sub,
                  categoryId: data.id,
                  categoryTitle: data.title,
                  price: Number(formData.basePrice) + idx * 2500,
                  duration: "45 - 60 mins",
                  dispatchSla: "Same-Day",
                  status: isActive ? "active" : "hidden",
                })
              );
              setServices((prev) => [...newServices, ...prev]);
              router.refresh();
            } else {
              const slug = formData.title
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/(^-|-$)/g, "");
              const fallbackCat: CategoryRow = {
                id: `cat_${Date.now()}`,
                title: formData.title,
                slug,
                iconName: "wrench",
                iconFamily: "MaterialCommunityIcons",
                description: formData.description,
                subServices: parsedSubs,
                basePrice: Number(formData.basePrice),
                isPopular: true,
                isActive,
                createdAt: new Date(),
                updatedAt: new Date(),
              };
              setItems((prev) => [...prev, fallbackCat]);
            }
            notifySaved(`Created category "${formData.title}"`);
            return true;
          }
        } else {
          const parentCat =
            items.find((c) => c.id === formData.serviceCategoryId) || items[0];
          const categoryTitle = parentCat
            ? parentCat.title
            : "General Service";
          const resolvedCatId = parentCat ? parentCat.id : "general";

          if (formData.editingId) {
            const existingService = services.find(
              (srv) => srv.id === formData.editingId
            );
            if (parentCat && existingService) {
              const updatedSubs = (parentCat.subServices || []).map((sub) =>
                sub === existingService.title ? formData.serviceTitle : sub
              );
              const res = await fetch("/api/v1/categories", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  id: parentCat.id,
                  subServices: updatedSubs,
                }),
              });
              if (!res.ok) return false;
              const { data } = await res.json();
              setItems((prev) =>
                prev.map((c) => (c.id === parentCat.id ? data : c))
              );
            }
            setServices((prev) =>
              prev.map((srv) =>
                srv.id === formData.editingId
                  ? {
                      ...srv,
                      title: formData.serviceTitle,
                      categoryId: resolvedCatId,
                      categoryTitle,
                      price: Number(formData.servicePrice) || 15000,
                      duration: formData.serviceDuration,
                      dispatchSla: formData.serviceSla,
                      status: formData.serviceStatus,
                    }
                  : srv
              )
            );
            router.refresh();
            notifySaved(`Updated service "${formData.serviceTitle}"`);
            return true;
          } else {
            const newSrv: BookableServiceRecord = {
              id: `srv_${Date.now()}`,
              title: formData.serviceTitle,
              categoryId: resolvedCatId,
              categoryTitle,
              price: Number(formData.servicePrice) || 15000,
              duration: formData.serviceDuration,
              dispatchSla: formData.serviceSla,
              status: formData.serviceStatus,
            };
            setServices((prev) => [newSrv, ...prev]);

            if (parentCat) {
              const updatedSubs = Array.from(
                new Set([
                  ...(parentCat.subServices || []),
                  formData.serviceTitle,
                ])
              );
              setItems((prev) =>
                prev.map((c) =>
                  c.id === parentCat.id
                    ? { ...c, subServices: updatedSubs }
                    : c
                )
              );
              await fetch("/api/v1/categories", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  id: parentCat.id,
                  subServices: updatedSubs,
                }),
              }).catch(() => {});
            }
            notifySaved(`Added service "${formData.serviceTitle}"`);
            return true;
          }
        }
      } catch {
        return false;
      } finally {
        setSaving(false);
      }
    },
    [items, notifySaved, router, services]
  );

  const saveCategory = useCallback(
    async (values: ServiceFormValues): Promise<CategoryActionResult> => {
      setSaving(true);
      try {
        const parsedSubs = values.subServices
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const isActive = values.visibility === "active";
        const isEdit = Boolean(values.editingId);

        const res = await fetch("/api/v1/categories", {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(isEdit ? { id: values.editingId } : {}),
            title: values.title.trim(),
            description: values.description.trim(),
            basePrice: Number(values.basePrice),
            subServices: parsedSubs,
            isActive,
            ...(isEdit ? {} : { isPopular: true }),
          }),
        });

        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          return {
            ok: false,
            message: err.error || "Failed to save service category",
          };
        }

        const { data } = await res.json();
        if (isEdit) {
          setItems((prev) =>
            prev.map((c) => (c.id === values.editingId ? data : c))
          );
          router.refresh();
          return { ok: true, message: `Updated "${data.title}"` };
        }

        setItems((prev) => [...prev, data]);
        router.refresh();
        return { ok: true, message: `Created "${data.title}"` };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : "Network error",
        };
      } finally {
        setSaving(false);
      }
    },
    [router]
  );

  const toggleCategoryActive = useCallback(
    async (cat: CategoryRow): Promise<CategoryActionResult> => {
      const nextActive = !cat.isActive;
      try {
        const res = await fetch("/api/v1/categories", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: cat.id, isActive: nextActive }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          return {
            ok: false,
            message: err.error || "Failed to update service status",
          };
        }
        const { data } = await res.json();
        setItems((prev) => prev.map((c) => (c.id === cat.id ? data : c)));
        router.refresh();
        return {
          ok: true,
          message: `${cat.title} marked ${nextActive ? "Active" : "Hidden"}`,
        };
      } catch {
        return { ok: false, message: "Network error updating service" };
      }
    },
    [router]
  );

  const deleteCategory = useCallback(
    async (
      id: string,
      onDeleted?: () => void
    ): Promise<CategoryActionResult> => {
      try {
        const res = await fetch(
          `/api/v1/categories?id=${encodeURIComponent(id)}`,
          { method: "DELETE" }
        );
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          return {
            ok: false,
            message: err.error || "Failed to delete service category",
          };
        }
        setItems((prev) => prev.filter((c) => c.id !== id));
        setServices((prev) => prev.filter((s) => s.categoryId !== id));
        onDeleted?.();
        router.refresh();
        return { ok: true, message: "Service category removed" };
      } catch {
        return { ok: false, message: "Network error deleting service" };
      }
    },
    [router]
  );

  const toggleServiceStatus = useCallback(
    async (id: string): Promise<CategoryActionResult> => {
      const target = services.find((s) => s.id === id);
      if (!target) return { ok: false, message: "Service not found" };
      const parent = items.find((c) => c.id === target.categoryId);
      if (parent) {
        const result = await toggleCategoryActive(parent);
        if (!result.ok) return result;
      }
      setServices((prev) =>
        prev.map((s) =>
          s.id === id
            ? { ...s, status: s.status === "active" ? "hidden" : "active" }
            : s
        )
      );
      notifySaved("Service visibility updated");
      return { ok: true, message: "Service visibility updated" };
    },
    [items, notifySaved, services, toggleCategoryActive]
  );

  const deleteService = useCallback(
    async (
      id: string,
      onDeleted?: () => void
    ): Promise<CategoryActionResult> => {
      const target = services.find((s) => s.id === id);
      if (!target) return { ok: false, message: "Service not found" };
      const parent = items.find((c) => c.id === target.categoryId);
      if (parent) {
        const updatedSubs = (parent.subServices || []).filter(
          (sub) => sub !== target.title
        );
        const res = await fetch("/api/v1/categories", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: parent.id, subServices: updatedSubs }),
        });
        if (!res.ok) {
          return { ok: false, message: "Failed to persist sub-service removal" };
        }
        const { data } = await res.json();
        setItems((prev) => prev.map((c) => (c.id === parent.id ? data : c)));
      }
      setServices((prev) => prev.filter((s) => s.id !== id));
      onDeleted?.();
      router.refresh();
      notifySaved("Bookable service removed");
      return { ok: true, message: "Bookable service removed" };
    },
    [items, notifySaved, router, services]
  );

  const batchToggleCategoryActive = useCallback(
    async (
      ids: string[],
      nextActive: boolean
    ): Promise<CategoryActionResult> => {
      let updatedCount = 0;
      const updatedMap = new Map<string, CategoryRow>();
      for (const id of ids) {
        try {
          const res = await fetch("/api/v1/categories", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, isActive: nextActive }),
          });
          if (res.ok) {
            const { data } = await res.json();
            updatedMap.set(id, data);
            updatedCount++;
          }
        } catch {
          // Continue remaining
        }
      }
      if (updatedMap.size > 0) {
        setItems((prev) => prev.map((c) => updatedMap.get(c.id) ?? c));
        router.refresh();
      }
      return {
        ok: updatedCount > 0,
        message: `Updated ${updatedCount} service(s) to ${nextActive ? "Active" : "Hidden"}`,
      };
    },
    [router]
  );

  const batchDeleteCategories = useCallback(
    async (ids: string[]): Promise<CategoryActionResult> => {
      try {
        const res = await fetch(
          `/api/v1/categories?ids=${encodeURIComponent(ids.join(","))}`,
          { method: "DELETE" }
        );
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          return {
            ok: false,
            message: err.error || "Failed to delete selected services",
          };
        }
        setItems((prev) => prev.filter((c) => !ids.includes(c.id)));
        setServices((prev) => prev.filter((s) => !ids.includes(s.categoryId)));
        router.refresh();
        return { ok: true, message: `Removed ${ids.length} service(s)` };
      } catch {
        return { ok: false, message: "Network error removing services" };
      }
    },
    [router]
  );

  const batchDeleteServices = useCallback(
    async (ids: string[]): Promise<CategoryActionResult> => {
      const toRemove = services.filter((s) => ids.includes(s.id));
      const grouped = new Map<string, Set<string>>();
      for (const srv of toRemove) {
        const set = grouped.get(srv.categoryId) ?? new Set<string>();
        set.add(srv.title);
        grouped.set(srv.categoryId, set);
      }

      for (const [catId, titlesToRemove] of grouped.entries()) {
        const parent = items.find((c) => c.id === catId);
        if (!parent) continue;
        const updatedSubs = (parent.subServices || []).filter(
          (sub) => !titlesToRemove.has(sub)
        );
        const res = await fetch("/api/v1/categories", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: parent.id, subServices: updatedSubs }),
        });
        if (res.ok) {
          const { data } = await res.json();
          setItems((prev) => prev.map((c) => (c.id === parent.id ? data : c)));
        }
      }

      setServices((prev) => prev.filter((s) => !ids.includes(s.id)));
      router.refresh();
      const msg = `Removed ${toRemove.length} service(s)`;
      notifySaved(msg);
      return { ok: true, message: msg };
    },
    [items, notifySaved, router, services]
  );

  return {
    items,
    setItems,
    services,
    setServices,
    saving,
    savedBanner,
    notifySaved,
    saveCategory,
    saveCategoryOrService,
    toggleCategoryActive,
    deleteCategory,
    toggleServiceStatus,
    deleteService,
    batchToggleCategoryActive,
    batchDeleteCategories,
    batchDeleteServices,
  };
}

