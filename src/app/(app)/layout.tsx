import { BottomNav } from "@/components/BottomNav";
import { NotificationOpener } from "@/components/NotificationOpener";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <main className="mx-auto max-w-xl px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-32">{children}</main>
      <BottomNav />
      <NotificationOpener />
    </>
  );
}
