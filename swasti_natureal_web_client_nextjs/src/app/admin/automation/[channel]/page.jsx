import { Guard } from '@/shells/AdminShell.jsx';
import AutomationPage from '@/views/automation/AutomationPage.jsx';

/** Permissions are checked per page inside AutomationPage (inbox.manage / automation.manage). */
export default function Page() {
  return <Guard><AutomationPage /></Guard>;
}
