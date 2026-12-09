/** Whether Postmännche runs on a phone or tablet, where Delta Chat is installed on the same device. */
export function onPhone(): boolean {
  const data = (navigator as Navigator & { userAgentData?: { mobile: boolean } }).userAgentData;
  return data?.mobile || /Android|iPhone|iPad|iPod|Mobile/.test(navigator.userAgent);
}
