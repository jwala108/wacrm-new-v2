// The message the owner copies and sends to a client after creating
// their login or resetting their password. Fixed English on purpose:
// it is sent as-is, whatever language the owner's UI is in.

export function buildLoginMessage(args: {
  loginUrl: string;
  email: string;
  password: string;
}): string {
  return [
    "Your WACRM is ready",
    `Link: ${args.loginUrl}`,
    `Email: ${args.email}`,
    `Temporary password: ${args.password}`,
    "Please set a new password after your first login.",
  ].join("\n");
}
