/*
 * Cloud backup settings for Tallyshift. The values here are public identifiers,
 * not secrets: they only tell Dropbox and Google which app is asking. Each person
 * still signs in to their own account, and their backup goes to their own storage.
 *
 * Leave a value empty to hide that option. See README.md, "Automatic backup", for
 * the 5-minute setup of each one.
 */
window.TallyshiftSyncConfig = {
  // Dropbox app key (an "App folder" app with files.content.read and files.content.write).
  dropboxAppKey: '',
  // Google OAuth client ID (type "Web application") with the Drive API turned on.
  googleClientId: ''
};
