"use client";

import { createContext, useContext } from "react";

export type AdminIdentity = { id: string; name: string; email: string };

export type AdminContextValue = {
  user: AdminIdentity;
  locale: "en" | "zh";
  timezone: string;
  theme: "light" | "dark";
  t: (en: string, zh: string) => string;
  request: <T>(path: string, body?: object, method?: string) => Promise<T>;
  toast: (message: string) => void;
  setTheme: (theme: "light" | "dark") => Promise<void>;
  toggleLocale: () => Promise<void>;
};

export const AdminContext = createContext<AdminContextValue | null>(null);

export function useAdmin() {
  const context = useContext(AdminContext);
  if (!context) throw new Error("Missing admin context");
  return context;
}
