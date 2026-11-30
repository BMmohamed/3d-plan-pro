export type PlanViewerType = 'obj' | 'html';

export type ApartmentStatus = 'available' | 'reserved' | 'sold';

export interface ApartmentUnit {
  id: string;
  label: string;
  area?: string;
  rooms?: string;
  status?: ApartmentStatus;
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
