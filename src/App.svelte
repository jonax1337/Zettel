<script lang="ts">
  import Router from "svelte-spa-router";
  import { wrap } from "svelte-spa-router/wrap";
  import Layout from "$lib/components/Layout.svelte";
  import Dashboard from "./routes/Dashboard.svelte";
  import CustomersList from "./routes/CustomersList.svelte";
  import CustomerEdit from "./routes/CustomerEdit.svelte";
  import CustomerDetail from "./routes/CustomerDetail.svelte";
  import InvoicesList from "./routes/InvoicesList.svelte";
  import InvoiceEdit from "./routes/InvoiceEdit.svelte";
  import InvoiceDetail from "./routes/InvoiceDetail.svelte";
  import OffersList from "./routes/OffersList.svelte";
  import OfferEdit from "./routes/OfferEdit.svelte";
  import OfferDetail from "./routes/OfferDetail.svelte";
  import RecurringList from "./routes/RecurringList.svelte";
  import RecurringEdit from "./routes/RecurringEdit.svelte";
  import RecurringExpensesList from "./routes/RecurringExpensesList.svelte";
  import RecurringExpenseEdit from "./routes/RecurringExpenseEdit.svelte";
  import VendorsList from "./routes/VendorsList.svelte";
  import VendorEdit from "./routes/VendorEdit.svelte";
  import CatalogList from "./routes/CatalogList.svelte";
  import CatalogEdit from "./routes/CatalogEdit.svelte";
  import BankImport from "./routes/BankImport.svelte";
  import ExpensesList from "./routes/ExpensesList.svelte";
  import ExpenseEdit from "./routes/ExpenseEdit.svelte";
  import TimeTracking from "./routes/TimeTracking.svelte";
  import TimeProjects from "./routes/TimeProjects.svelte";
  import RemindersList from "./routes/RemindersList.svelte";
  import ReminderEdit from "./routes/ReminderEdit.svelte";
  import UstvaReport from "./routes/UstvaReport.svelte";
  import EuerReport from "./routes/EuerReport.svelte";
  import YearEndReport from "./routes/YearEndReport.svelte";
  import VatReturnReport from "./routes/VatReturnReport.svelte";
  import ZmReport from "./routes/ZmReport.svelte";
  import TaxReport from "./routes/TaxReport.svelte";
  import Validate from "./routes/Validate.svelte";
  import Settings from "./routes/Settings.svelte";
  import SettingsCompany from "./routes/settings/Company.svelte";
  import SettingsTax from "./routes/settings/Tax.svelte";
  import TransactionsList from "./routes/TransactionsList.svelte";
  import TransactionEdit from "./routes/TransactionEdit.svelte";
  import FlatRatesList from "./routes/FlatRatesList.svelte";
  import FlatRateEdit from "./routes/FlatRateEdit.svelte";
  import AssetsList from "./routes/AssetsList.svelte";
  import AssetEdit from "./routes/AssetEdit.svelte";
  import SettingsExpenseCategories from "./routes/settings/ExpenseCategories.svelte";
  import SettingsDocuments from "./routes/settings/Documents.svelte";
  import SettingsEInvoice from "./routes/settings/EInvoice.svelte";
  import SettingsMail from "./routes/settings/Mail.svelte";
  import SettingsAppearance from "./routes/settings/Appearance.svelte";
  import SettingsData from "./routes/settings/Data.svelte";
  import SettingsServer from "./routes/settings/Server.svelte";
  import SettingsUpdates from "./routes/settings/Updates.svelte";
  import SettingsAdvanced from "./routes/settings/Advanced.svelte";
  import Export from "./routes/Export.svelte";
  import ReportsHub from "./routes/ReportsHub.svelte";
  import NotFound from "./routes/NotFound.svelte";
  import { onMount } from "svelte";
  import { checkForUpdate, currentUpdateTarget, isTauri } from "$lib/device/updater";
  import { updateCheckReady } from "$lib/device/update-gate";
  import { runningConnectionMode } from "$lib/device/connection-mode";
  import { connectionWatch } from "$lib/device/connection-watch.svelte";
  import { versionLabel } from "$lib/utils/version-order";
  import { toast, PERSISTENT_TOAST } from "$lib/ui";

  const UPDATE_CHECK_DELAY_MS = 10_000;

  async function offerUpdateIfAvailable() {
    try {
      const target = await currentUpdateTarget();
      const result = await checkForUpdate(target);
      if (!result.available) return;
      const { install } = result;
      if (!install) {
        toast.show(`${versionLabel(result.version)} verfügbar: zuerst den Zettel Server aktualisieren`, {
          description: result.notice ?? undefined,
          duration: PERSISTENT_TOAST,
        });
        return;
      }
      const forServer = target.kind === "exact";
      toast.action(
        forServer ? `Server läuft mit ${versionLabel(result.version)}: Zettel aktualisieren` : `Update ${versionLabel(result.version)} verfügbar`,
        { label: "Installieren", onClick: () => install() },
        {
          description: forServer
            ? "Mit der Version des Zettel Servers lässt sich die Verbindung wieder nutzen. Klick zum Herunterladen und Neustarten."
            : "Klick zum Herunterladen und Neustarten.",
          duration: PERSISTENT_TOAST,
        },
      );
    } catch {
      // Silent: offline, dev build without pubkey, etc.
    }
  }

  let startupDelayPassed = $state(false);
  let offered = false;

  // Once: after the start-up delay, and for a connected app once its server has told its version, so a
  // server that was out of reach at the start is not skipped for the whole run.
  $effect(() => {
    if (offered || !startupDelayPassed || !updateCheckReady(runningConnectionMode(), connectionWatch.view)) return;
    offered = true;
    void offerUpdateIfAvailable();
  });

  onMount(() => {
    if (!isTauri()) return;
    const timer = setTimeout(() => (startupDelayPassed = true), UPDATE_CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  });

  // svelte-spa-router's TS types are still Svelte 4-shaped; Svelte 5 Component<>
  // is structurally compatible at runtime, so we cast through unknown.
  function editorRoute(component: unknown, mode: "new" | "edit") {
    return wrap({ component: component as never, props: { mode } });
  }

  const routes = {
    "/": Dashboard,
    "/customers": CustomersList,
    "/customers/new": editorRoute(CustomerEdit, "new"),
    "/customers/:id/edit": editorRoute(CustomerEdit, "edit"),
    "/customers/:id": CustomerDetail,
    "/invoices": InvoicesList,
    "/invoices/new": editorRoute(InvoiceEdit, "new"),
    "/invoices/:id/edit": editorRoute(InvoiceEdit, "edit"),
    "/invoices/:id": InvoiceDetail,
    "/offers": OffersList,
    "/offers/new": editorRoute(OfferEdit, "new"),
    "/offers/:id/edit": editorRoute(OfferEdit, "edit"),
    "/offers/:id": OfferDetail,
    "/recurring": RecurringList,
    "/recurring/new": editorRoute(RecurringEdit, "new"),
    "/recurring/:id": editorRoute(RecurringEdit, "edit"),
    "/catalog": CatalogList,
    "/catalog/new": editorRoute(CatalogEdit, "new"),
    "/catalog/:id": editorRoute(CatalogEdit, "edit"),
    "/vendors": VendorsList,
    "/vendors/new": editorRoute(VendorEdit, "new"),
    "/vendors/:id": editorRoute(VendorEdit, "edit"),
    "/recurring-expenses": RecurringExpensesList,
    "/recurring-expenses/new": editorRoute(RecurringExpenseEdit, "new"),
    "/recurring-expenses/:id": editorRoute(RecurringExpenseEdit, "edit"),
    "/expenses": ExpensesList,
    "/expenses/new": editorRoute(ExpenseEdit, "new"),
    "/expenses/:id": editorRoute(ExpenseEdit, "edit"),
    "/time": TimeTracking,
    "/time/projects": TimeProjects,
    "/reminders": RemindersList,
    "/reminders/new/:invoiceId/:level": editorRoute(ReminderEdit, "new"),
    "/reminders/new/:invoiceId": editorRoute(ReminderEdit, "new"),
    "/reminders/:id": editorRoute(ReminderEdit, "edit"),
    "/transactions": TransactionsList,
    "/transactions/new": editorRoute(TransactionEdit, "new"),
    "/transactions/:id": editorRoute(TransactionEdit, "edit"),
    "/flat-rates": FlatRatesList,
    "/flat-rates/new": editorRoute(FlatRateEdit, "new"),
    "/flat-rates/:id": editorRoute(FlatRateEdit, "edit"),
    "/assets": AssetsList,
    "/assets/new": editorRoute(AssetEdit, "new"),
    "/assets/:id": editorRoute(AssetEdit, "edit"),
    "/bank-import": BankImport,
    "/reports": ReportsHub,
    "/reports/ustva": UstvaReport,
    "/reports/euer": EuerReport,
    "/reports/vat-return": VatReturnReport,
    "/reports/zm": ZmReport,
    "/reports/year-end": YearEndReport,
    "/reports/taxes": TaxReport,
    "/validate": Validate,
    "/settings": Settings,
    "/settings/company": SettingsCompany,
    "/settings/tax": SettingsTax,
    "/settings/categories": SettingsExpenseCategories,
    "/settings/documents": SettingsDocuments,
    "/settings/einvoice": SettingsEInvoice,
    "/settings/mail": SettingsMail,
    "/settings/appearance": SettingsAppearance,
    "/settings/data": SettingsData,
    "/settings/server": SettingsServer,
    "/settings/updates": SettingsUpdates,
    "/settings/advanced": SettingsAdvanced,
    "/export": Export,
    "*": NotFound,
  } as never;
</script>

<Layout>
  <Router {routes} />
</Layout>
