// Where the inspections file their photos, signatures and reports: a SharePoint document library ("Remorques", or
// "TEST_Remorques" for the trial) of the IceBox site, through Microsoft Graph with the site's own app registration
// (graph.ts). For local work and the tests, a simulated SharePoint on the disk answers the same way (local.ts).
// Folders and files are addressed by their path from the library's root, as segments.

export type DriveItem = { id: string; name: string; size: number; webUrl: string | null };

export type ThumbnailSize = "small" | "medium" | "large";

export type UploadSession = { uploadUrl: string; expiresAt: string | null };

export interface FileStore {
  readonly mode: "graph" | "local";
  // The library new inspections file into (its Graph drive id).
  libraryDriveId(): Promise<string>;
  ensureFolder(driveId: string, folder: string[]): Promise<DriveItem>;
  getItem(driveId: string, path: string[]): Promise<DriveItem | null>;
  // A pre-authenticated address the phone sends the file to, in pieces, without any other credential. A file of the
  // same name is replaced (a photo taken again keeps its name).
  createUploadSession(driveId: string, folder: string[], fileName: string): Promise<UploadSession>;
  uploadFile(driveId: string, folder: string[], fileName: string, bytes: Uint8Array, contentType: string): Promise<DriveItem>;
  download(driveId: string, itemId: string): Promise<Uint8Array>;
  // A smaller copy of a photo, made by SharePoint; null while it is not ready (right after the upload).
  thumbnail(driveId: string, itemId: string, size: ThumbnailSize): Promise<{ bytes: Uint8Array; contentType: string } | null>;
  deleteItem(driveId: string, itemId: string): Promise<void>;
}

// What SharePoint answered, said for the owner. `status` is the HTTP status (0 when SharePoint could not be reached).
export class FileStoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "FileStoreError";
  }
}
