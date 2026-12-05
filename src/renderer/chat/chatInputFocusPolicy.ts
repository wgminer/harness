/** Only focus the chat input after a turn when Harness already has document focus. */
export function shouldFocusChatInputAfterTurn(documentHasFocus: boolean): boolean {
  return documentHasFocus;
}
