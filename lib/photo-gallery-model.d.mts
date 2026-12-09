export interface PhotoGalleryState {
  hasPhotos: boolean;
  hasNavigation: boolean;
  currentIndex: number;
  counter: string | null;
}

export function getPhotoGalleryState(photoCount: number, selectedIndex?: number): PhotoGalleryState;
