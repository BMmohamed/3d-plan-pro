export type PlanViewerType = 'obj' | 'html';

export type ApartmentStatus = 'available' | 'reserved' | 'sold';

export interface ApartmentFloorPrice {
  floor: string;
  price: string;
  status?: ApartmentStatus;
}

export interface ApartmentUnit {
  id: string;
  label: string;
  /** مساحة الشقة صافي (يتم إدخالها يدوياً من لوحة الإدارة) */
  netArea?: string;
  /** مساحة الشقة مع الوجيبة (يتم إدخالها يدوياً من لوحة الإدارة) */
  areaWithWajiba?: string;
  /** حقل توافقي للبيانات السابقة */
  area?: string;
  rooms?: string;
  status?: ApartmentStatus;
  /** أسعار الشقة حسب الطابق/الدور */
  floorPrices?: ApartmentFloorPrice[];
}

export interface ProjectPlan {
  id: string;
  name: string;
  floor: string;
  description: string;
  thumbnail: string;
  viewerType: PlanViewerType;
  objFile?: string;
  mtlFile?: string;
  textureFiles?: Record<string, string>;
  htmlFile?: string;
  apartments: ApartmentUnit[];
  order: number;
  visible: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectsManifest {
  version: number;
  updatedAt: string;
  projects: ProjectPlan[];
}
