// LADR: A request that may have reached Salesforce without us getting its answer. Nothing may send
// it again automatically, so the user has to check before trying again.

/** The user-facing message for such a request */
export function buildMaybeSentMessage(reason: string): string {
    return `${reason}. The request may have gone through. Check before trying again.`;
}

/** Thrown for a request that was handed to the proxy and got no usable answer */
export class MaybeSentError extends Error {
    constructor(reason: string) {
        super(buildMaybeSentMessage(reason));
    }
}
