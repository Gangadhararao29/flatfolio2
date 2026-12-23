import { Routes } from '@angular/router';
import { signedInGuard, superAdminGuard } from './admin/admin.guard';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./home/home.page').then((module) => module.HomePage),
  },
  {
    path: 'super-admin',
    canActivate: [superAdminGuard],
    loadComponent: () => import('./super-admin/super-admin.page').then((module) => module.SuperAdminPage),
  },
  {
    path: 'admin/apartments/new',
    canActivate: [signedInGuard],
    data: { mode: 'create' },
    loadComponent: () => import('./apartment-admin/apartment-admin.page').then((module) => module.ApartmentAdminPage),
  },
  {
    path: 'admin/apartments/:apartmentId',
    canActivate: [signedInGuard],
    data: { mode: 'edit' },
    loadComponent: () => import('./apartment-admin/apartment-admin.page').then((module) => module.ApartmentAdminPage),
  },
  {
    path: 'admin',
    loadComponent: () => import('./admin/admin.page').then((module) => module.AdminPage),
  },
  {
    path: 'apartment/:apartmentId/fund',
    loadComponent: () => import('./fund/apartment-fund.page').then((module) => module.ApartmentFundPage),
  },
  {
    path: ':apartmentId/fund',
    loadComponent: () => import('./fund/apartment-fund.page').then((module) => module.ApartmentFundPage),
  },
  {
    path: ':apartmentId',
    loadComponent: () => import('./apartment/apartment.page').then((module) => module.ApartmentPage),
  },
  { path: '**', redirectTo: '' },
];
