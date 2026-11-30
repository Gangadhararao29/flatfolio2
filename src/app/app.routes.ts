import { Routes } from '@angular/router';
import { appAdminGuard } from './admin/admin.guard';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./home/home.page').then((module) => module.HomePage),
  },
  {
    path: 'admin/apartments/new',
    canActivate: [appAdminGuard],
    data: { mode: 'create' },
    loadComponent: () => import('./apartment-admin/apartment-admin.page').then((module) => module.ApartmentAdminPage),
  },
  {
    path: 'admin/apartments/:apartmentId',
    canActivate: [appAdminGuard],
    data: { mode: 'edit' },
    loadComponent: () => import('./apartment-admin/apartment-admin.page').then((module) => module.ApartmentAdminPage),
  },
  {
    path: 'admin',
    loadComponent: () => import('./admin/admin.page').then((module) => module.AdminPage),
  },
  {
    path: ':apartmentId',
    loadComponent: () => import('./apartment/apartment.page').then((module) => module.ApartmentPage),
  },
  { path: '**', redirectTo: '' },
];
