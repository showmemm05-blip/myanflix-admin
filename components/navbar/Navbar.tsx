"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { KeyRound, Languages, Menu, Search, Settings, UserRound } from "lucide-react";
import { getPageTitle } from "@/lib/nav-config";
import { useRole } from "@/lib/context/role-context";
import { useSidebar } from "@/lib/context/sidebar-context";
import { useLanguage } from "@/lib/context/language-context";
import { AdminNotifications } from "@/components/navbar/AdminNotifications";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { ChangePasswordDialog } from "@/components/settings/ChangePasswordDialog";
import { RoleBadge } from "@/components/shared/RoleBadge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";

export function Navbar() {
  const pathname = usePathname();
  const { currentUser, role, roleName } = useRole();
  const { mobileOpen, setMobileOpen } = useSidebar();
  const { t, language, setLanguage } = useLanguage();
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b border-border bg-background/85 px-4 backdrop-blur-xl sm:px-6">
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="max-w-64 p-0">
          <SheetTitle className="sr-only">{t.navbar.mobileNavTitle}</SheetTitle>
          <Sidebar mobile />
        </SheetContent>
      </Sheet>

      <Button
        variant="ghost"
        size="icon"
        className="md:hidden"
        onClick={() => setMobileOpen(true)}
        aria-label={t.navbar.openNavigation}
      >
        <Menu className="size-5" />
      </Button>

      <div className="flex min-w-0 flex-1 items-center gap-3">
        <h1 className="truncate text-base font-semibold sm:text-lg">
          {getPageTitle(pathname, t)}
        </h1>
        <RoleBadge role={role} label={roleName} className="hidden sm:inline-flex" />
      </div>

      <div className="relative hidden w-full max-w-xs lg:block">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder={t.navbar.searchPlaceholder}
          className="bg-secondary/50 pl-9"
          onKeyDown={(e) => {
            if (e.key === "Enter") toast.info(t.navbar.searchNotWiredToast);
          }}
        />
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="icon" aria-label={t.language.switcherLabel} title={t.language.switcherLabel} />
          }
        >
          <Languages className="size-5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-36">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => setLanguage("en")} className={language === "en" ? "font-semibold" : undefined}>
              English
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setLanguage("mm")} className={language === "mm" ? "font-semibold" : undefined}>
              မြန်မာ
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <AdminNotifications />

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button className="rounded-full ring-offset-background transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          }
        >
          <Avatar className="size-8 border border-border">
            <AvatarImage src={currentUser.avatarUrl ?? undefined} alt={currentUser.name} />
            <AvatarFallback>{currentUser.name.slice(0, 2)}</AvatarFallback>
          </Avatar>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="truncate">{currentUser.name}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href={`/users/${currentUser.id}`} />}>
              <UserRound className="size-4" />
              {t.navbar.viewProfile}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setChangePasswordOpen(true)}>
              <KeyRound className="size-4" />
              {t.navbar.changePassword}
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href="/settings" />}>
              <Settings className="size-4" />
              {t.navbar.settings}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Outside the menu on purpose: closing the menu must not unmount the dialog it opened. */}
      <ChangePasswordDialog open={changePasswordOpen} onOpenChange={setChangePasswordOpen} />
    </header>
  );
}
