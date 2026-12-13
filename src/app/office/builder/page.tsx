import { redirect } from "next/navigation";

export default function OfficeBuilderPage() {
  redirect("/office?edit=1");
}
