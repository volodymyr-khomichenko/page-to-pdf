/** Line-delimited test events. Node has no built-in JSON reporter. */
export default async function* jsonReporter(source) {
  for await (const event of source) {
    if (event?.type === "test:pass" || event?.type === "test:fail") {
      const error = event.data?.details?.error;
      const message = error?.message || error?.cause?.message || "";
      yield `${JSON.stringify({
        type: event.type,
        data: {
          name: event.data?.name || "",
          skip: event.data?.skip || null,
          error: String(message).slice(0, 500),
        },
      })}\n`;
    }
  }
}
