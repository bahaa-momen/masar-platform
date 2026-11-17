/** Phase 11H (decision B): a menu section is shown unless it is the assistant and the assistant is not known to be on (null = not known yet). Unit-tested. */
export const sectionShown = (id: string, assistantOn: boolean | null): boolean => id !== 'assistant' || assistantOn === true;
