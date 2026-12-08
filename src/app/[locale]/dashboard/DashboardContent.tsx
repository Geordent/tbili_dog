// ============================================
// Dashboard Content (Client Component)
// ============================================

'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link, useRouter } from '@/i18n/routing';
import { createSupabaseBrowser } from '@/lib/supabase/client';
import { format } from 'date-fns';
import {
  Calendar,
  Dog,
  User,
  LogOut,
  Phone,
  PawPrint,
  Clock,
  CheckCircle2,
  XCircle,
  Plus,
  ArrowLeft,
  X,
  Edit2,
  Trash2,
  Save,
  Loader2,
  Camera,
  ImageIcon,
  Menu,
  Home,
  MessageCircle,
  ExternalLink,
  Settings,
} from 'lucide-react';
import Image from 'next/image';
import TelegramConnectNudge from '@/components/TelegramConnectNudge';
import type { User as AuthUser } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/types';

type Profile = Database['public']['Tables']['profiles']['Row'];
type Pet = Database['public']['Tables']['pets']['Row'];
type Booking = Database['public']['Tables']['bookings']['Row'] & {
  pet?: { name: string; breed: string | null; photo_url: string | null };
};

interface DashboardContentProps {
  user: AuthUser;
  profile: Profile | null;
  isAdmin?: boolean;
  pets: Pet[];
  bookings: Booking[];
}

const statusIcons: Record<string, React.ReactNode> = {
  pending: <Clock className="w-4 h-4 text-amber-500" />,
  confirmed: <CheckCircle2 className="w-4 h-4 text-sage-500" />,
  rejected: <XCircle className="w-4 h-4 text-red-500" />,
  cancelled: <XCircle className="w-4 h-4 text-gray-400" />,
  completed: <CheckCircle2 className="w-4 h-4 text-blue-500" />,
};

const statusColors: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  confirmed: 'bg-sage-50 text-sage-700 border-sage-200',
  rejected: 'bg-red-50 text-red-700 border-red-200',
  cancelled: 'bg-gray-50 text-gray-500 border-gray-200',
  completed: 'bg-blue-50 text-blue-700 border-blue-200',
};

// Modal Component
function Modal({
  isOpen,
  onClose,
  title,
  children,
}: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-xl p-6 w-full max-w-md mx-4">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-gray-900">{title}</h3>
          <button
            onClick={onClose}
            className="p-2 hover:bg-gray-100 rounded-full transition-colors"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export default function DashboardContent({
  user,
  profile: initialProfile,
  isAdmin = false,
  pets: initialPets,
  bookings: initialBookings,
}: DashboardContentProps) {
  const t = useTranslations();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<'bookings' | 'pets' | 'profile'>('bookings');
  const [profile, setProfile] = useState(initialProfile);
  const [pets, setPets] = useState(initialPets);

  // Modal states
  const [showPetModal, setShowPetModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [editingPet, setEditingPet] = useState<Pet | null>(null);

  // Form states
  const [petForm, setPetForm] = useState({ name: '', breed: '', age: '' });
  const [profileForm, setProfileForm] = useState({
    fullName: profile?.full_name || '',
    phone: profile?.phone || '',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Photo states
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [lightboxPhoto, setLightboxPhoto] = useState<string | null>(null);

  // Mobile menu state
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [connectingTelegram, setConnectingTelegram] = useState(false);
  const [bookings, setBookings] = useState<Booking[]>(initialBookings);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Cancel own booking (future, still-active bookings only)
  const handleCancelBooking = async (id: string) => {
    if (cancellingId) return;
    if (!window.confirm(t('dashboard.cancelConfirm'))) return;
    setCancellingId(id);
    setError('');
    try {
      const res = await fetch(`/api/bookings/${id}/cancel`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || t('errors.somethingWrong'));
        return;
      }
      setBookings((prev) =>
        prev.map((b) => (b.id === id ? { ...b, status: 'cancelled' } : b))
      );
    } catch {
      setError(t('errors.somethingWrong'));
    } finally {
      setCancellingId(null);
    }
  };

  // Generate a one-time Telegram connect link and open it
  const handleConnectTelegram = async () => {
    if (connectingTelegram) return;
    setConnectingTelegram(true);
    try {
      const res = await fetch('/api/telegram/connect');
      const data = await res.json();
      if (res.ok && data.url) {
        window.open(data.url, '_blank', 'noopener,noreferrer');
      } else {
        setError(data.error || 'Failed to create Telegram link');
      }
    } catch {
      setError('Failed to create Telegram link');
    } finally {
      setConnectingTelegram(false);
    }
  };

  const handleLogout = async () => {
    const supabase = createSupabaseBrowser();
    await supabase.auth.signOut();
    router.push('/');
    router.refresh();
  };

  // Pet handlers
  const openAddPetModal = () => {
    setEditingPet(null);
    setPetForm({ name: '', breed: '', age: '' });
    setError('');
    setShowPetModal(true);
  };

  const openEditPetModal = (pet: Pet) => {
    setEditingPet(pet);
    setPetForm({
      name: pet.name,
      breed: pet.breed || '',
      age: pet.age?.toString() || '',
    });
    setError('');
    setShowPetModal(true);
  };

  const handleSavePet = async () => {
    if (!petForm.name.trim()) {
      setError(t('dashboard.petNameRequired'));
      return;
    }

    setLoading(true);
    setError('');

    try {
      const payload = {
        name: petForm.name.trim(),
        breed: petForm.breed.trim() || undefined,
        age: petForm.age ? parseInt(petForm.age, 10) : null,
      };

      if (editingPet) {
        // Update existing pet
        const res = await fetch(`/api/pets/${editingPet.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        if (!res.ok) throw new Error('Failed to update pet');

        const { pet } = await res.json();
        setPets(pets.map((p) => (p.id === editingPet.id ? pet : p)));
      } else {
        // Create new pet
        const res = await fetch('/api/pets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        if (!res.ok) throw new Error('Failed to create pet');

        const { pet } = await res.json();
        setPets([pet, ...pets]);
      }

      setShowPetModal(false);
    } catch (err) {
      setError(t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  const handleDeletePet = async (petId: string) => {
    if (!confirm(t('dashboard.confirmDeletePet'))) return;

    try {
      const res = await fetch(`/api/pets/${petId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to delete pet');
      setPets(pets.filter((p) => p.id !== petId));
    } catch (err) {
      alert(t('common.error'));
    }
  };

  // Photo upload handler
  const handlePhotoUpload = async (petId: string, file: File) => {
    setUploadingPhoto(true);
    try {
      const formData = new FormData();
      formData.append('photo', file);

      const res = await fetch(`/api/pets/${petId}/photo`, {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to upload photo');
      }

      const { pet: updatedPet } = await res.json();
      setPets(pets.map((p) => (p.id === petId ? updatedPet : p)));

      if (editingPet?.id === petId) {
        setEditingPet(updatedPet);
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setUploadingPhoto(false);
    }
  };

  // Profile handlers
  const openProfileModal = () => {
    setProfileForm({
      fullName: profile?.full_name || '',
      phone: profile?.phone || '',
    });
    setError('');
    setShowProfileModal(true);
  };

  const handleSaveProfile = async () => {
    if (!profileForm.fullName.trim() || !profileForm.phone.trim()) {
      setError(t('dashboard.profileFieldsRequired'));
      return;
    }

    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: profileForm.fullName.trim(),
          phone: profileForm.phone.trim(),
        }),
      });

      if (!res.ok) throw new Error('Failed to update profile');

      const { profile: updatedProfile } = await res.json();
      setProfile(updatedProfile);
      setShowProfileModal(false);
    } catch (err) {
      setError(t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-pattern">
      {/* Header */}
      <header className="glass border-b border-orange-100 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <Link href="/" className="flex items-center gap-2">
              <div className="w-10 h-10 bg-gradient-to-br from-orange-400 to-amber-500 rounded-xl flex items-center justify-center shadow-lg shadow-orange-200">
                <span className="text-white text-xl">🐕</span>
              </div>
              <span className="font-bold text-gray-900 text-lg">
                {t('common.brandName')}
              </span>
            </Link>

            {/* Desktop Navigation */}
            <div className="hidden md:flex items-center gap-4">
              {isAdmin && (
                <Link
                  href="/admin"
                  className="flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-gradient-to-br from-orange-400 to-amber-500 rounded-xl shadow-lg shadow-orange-200 hover:shadow-orange-300 transition-shadow"
                >
                  <Settings className="w-4 h-4" />
                  <span>Админ-панель</span>
                </Link>
              )}
              <span className="text-sm text-gray-500">
                {profile?.full_name || user.email}
              </span>
              <button
                onClick={handleLogout}
                className="flex items-center gap-2 px-3 py-2 text-gray-600 hover:text-red-500 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                <span>{t('nav.logout')}</span>
              </button>
            </div>

            {/* Mobile Menu Button */}
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden flex items-center justify-center w-10 h-10 rounded-xl bg-orange-50 hover:bg-orange-100 transition-colors"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5 text-orange-600" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Menu Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-50 md:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Mobile Menu Slide-out */}
      <div
        className={`fixed top-0 right-0 h-full w-72 bg-white shadow-2xl z-50 transform transition-transform duration-300 ease-in-out md:hidden ${
          mobileMenuOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Menu Header */}
        <div className="flex items-center justify-between p-4 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-gradient-to-br from-orange-400 to-amber-500 rounded-lg flex items-center justify-center">
              <span className="text-white text-sm">🐕</span>
            </div>
            <span className="font-bold text-gray-900">{t('common.brandName')}</span>
          </div>
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="flex items-center justify-center w-8 h-8 rounded-lg hover:bg-gray-100 transition-colors"
            aria-label="Close menu"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        {/* User Info */}
        <div className="p-4 border-b border-gray-100 bg-gray-50">
          <p className="text-sm font-medium text-gray-900 truncate">
            {profile?.full_name || user.email}
          </p>
          <p className="text-xs text-gray-500 truncate">{user.email}</p>
        </div>

        {/* Navigation Links */}
        <nav className="p-4">
          <ul className="space-y-2">
            <li>
              <Link
                href="/"
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center gap-3 px-4 py-3 rounded-xl text-gray-700 hover:bg-orange-50 hover:text-orange-600 transition-colors"
              >
                <Home className="w-5 h-5" />
                <span className="font-medium">{t('nav.home')}</span>
              </Link>
            </li>
            {isAdmin && (
              <li>
                <Link
                  href="/admin"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center gap-3 px-4 py-3 rounded-xl text-orange-600 bg-orange-50 hover:bg-orange-100 transition-colors"
                >
                  <Settings className="w-5 h-5" />
                  <span className="font-medium">Админ-панель</span>
                </Link>
              </li>
            )}
            <li>
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  handleLogout();
                }}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-red-600 hover:bg-red-50 transition-colors"
              >
                <LogOut className="w-5 h-5" />
                <span className="font-medium">{t('nav.logout')}</span>
              </button>
            </li>
          </ul>
        </nav>
      </div>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Welcome */}
        <div className="mb-8">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-primary-500 mb-4 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            {t('common.back')}
          </Link>
          <h1 className="text-3xl font-bold text-gradient">
            {t('dashboard.welcome', { name: profile?.full_name || '' })}
          </h1>
        </div>

        {/* Until Telegram is linked, booking answers cannot reach the client:
            ask for it prominently on every tab. */}
        {!profile?.telegram_user_id && (
          <div className="mb-8">
            <TelegramConnectNudge onLinked={() => router.refresh()} />
          </div>
        )}

        {/* Tabs */}
        <div className="flex gap-1 mb-8 overflow-x-auto pb-2 border-b border-gray-200">
          <button
            onClick={() => setActiveTab('bookings')}
            className={`flex items-center gap-2 px-5 py-3 rounded-t-xl font-semibold transition-all border-b-2 ${
              activeTab === 'bookings'
                ? 'bg-white text-orange-600 border-orange-500 -mb-[2px] shadow-sm'
                : 'bg-gray-50 text-gray-500 border-transparent hover:bg-white hover:text-gray-700'
            }`}
          >
            <Calendar className="w-4 h-4" />
            {t('dashboard.myBookings')}
          </button>
          <button
            onClick={() => setActiveTab('pets')}
            className={`flex items-center gap-2 px-5 py-3 rounded-t-xl font-semibold transition-all border-b-2 ${
              activeTab === 'pets'
                ? 'bg-white text-orange-600 border-orange-500 -mb-[2px] shadow-sm'
                : 'bg-gray-50 text-gray-500 border-transparent hover:bg-white hover:text-gray-700'
            }`}
          >
            <PawPrint className="w-4 h-4" />
            {t('dashboard.myPets')}
          </button>
          <button
            onClick={() => setActiveTab('profile')}
            className={`flex items-center gap-2 px-5 py-3 rounded-t-xl font-semibold transition-all border-b-2 ${
              activeTab === 'profile'
                ? 'bg-white text-orange-600 border-orange-500 -mb-[2px] shadow-sm'
                : 'bg-gray-50 text-gray-500 border-transparent hover:bg-white hover:text-gray-700'
            }`}
          >
            <User className="w-4 h-4" />
            {t('dashboard.profile')}
          </button>
        </div>

        {/* Content */}
        <div className="bg-white rounded-3xl shadow-xl p-6 md:p-8">
          {/* Bookings Tab */}
          {activeTab === 'bookings' && (
            <div>
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-xl font-bold text-gray-900">
                  {t('dashboard.myBookings')}
                </h2>
                <Link
                  href="/#booking"
                  className="flex items-center gap-2 px-4 py-2 gradient-primary rounded-xl hover:opacity-90 transition-all"
                >
                  <Plus className="w-4 h-4" />
                  {t('booking.bookNow')}
                </Link>
              </div>

              {bookings.length === 0 ? (
                <div className="text-center py-12">
                  <Calendar className="w-12 h-12 text-gray-300 mx-auto mb-4" />
                  <p className="text-gray-500">{t('dashboard.noBookings')}</p>
                  <Link
                    href="/"
                    className="text-primary-500 hover:text-primary-600 font-medium mt-2 inline-block"
                  >
                    {t('booking.bookNow')} →
                  </Link>
                </div>
              ) : (
                <div className="space-y-4">
                  {bookings.map((booking) => (
                    <div
                      key={booking.id}
                      className="border border-gray-100 rounded-2xl p-4 hover:shadow-md transition-shadow"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="flex items-start gap-4">
                          {booking.pet?.photo_url ? (
                            <div className="w-12 h-12 rounded-xl overflow-hidden flex-shrink-0">
                              <Image
                                src={booking.pet.photo_url}
                                alt={booking.pet.name || 'Pet'}
                                width={48}
                                height={48}
                                className="w-full h-full object-cover"
                              />
                            </div>
                          ) : (
                            <div className="w-12 h-12 bg-orange-100 rounded-xl flex items-center justify-center flex-shrink-0">
                              <span className="text-xl">🐕</span>
                            </div>
                          )}
                          <div>
                            <h3 className="font-semibold text-gray-900">
                              {booking.pet?.name || 'Pet'}
                            </h3>
                            <p className="text-sm text-gray-500">
                              {format(new Date(booking.start_date), 'dd.MM.yyyy')} -{' '}
                              {format(new Date(booking.end_date), 'dd.MM.yyyy')}
                            </p>
                            <p className="text-sm text-gray-500">
                              {t(`services.${booking.service_type}.name`)}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-4">
                          <span className="text-lg font-bold text-primary-500">
                            {booking.total_price} GEL
                          </span>
                          <span
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium border ${
                              statusColors[booking.status]
                            }`}
                          >
                            {statusIcons[booking.status]}
                            {t(`dashboard.bookingStatus.${booking.status}`)}
                          </span>
                        </div>
                      </div>
                      {(booking.status === 'rejected' || booking.status === 'cancelled') &&
                        booking.status_reason && (
                          <p className="mt-3 text-sm text-gray-600">
                            {t('dashboard.statusReason')}: {booking.status_reason}
                          </p>
                        )}
                      {(booking.status === 'pending' || booking.status === 'confirmed') && (
                        <div className="mt-3 pt-3 border-t border-gray-100 flex justify-end">
                          <button
                            onClick={() => handleCancelBooking(booking.id)}
                            disabled={cancellingId === booking.id}
                            className="text-sm text-red-500 hover:text-red-600 disabled:text-red-300 font-medium"
                          >
                            {cancellingId === booking.id ? '…' : t('dashboard.cancelBooking')}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Pets Tab */}
          {activeTab === 'pets' && (
            <div>
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-xl font-bold text-gray-900">
                  {t('dashboard.myPets')}
                </h2>
                <button
                  onClick={openAddPetModal}
                  className="flex items-center gap-2 px-4 py-2 gradient-primary rounded-xl hover:opacity-90 transition-all"
                >
                  <Plus className="w-4 h-4" />
                  {t('dashboard.addPet')}
                </button>
              </div>

              {pets.length === 0 ? (
                <div className="text-center py-12">
                  <PawPrint className="w-12 h-12 text-gray-300 mx-auto mb-4" />
                  <p className="text-gray-500">{t('dashboard.noPets')}</p>
                  <button
                    onClick={openAddPetModal}
                    className="text-primary-500 hover:text-primary-600 font-medium mt-2 inline-block"
                  >
                    {t('dashboard.addPet')} →
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {pets.map((pet) => (
                    <div
                      key={pet.id}
                      className="border border-gray-100 rounded-2xl p-4 hover:shadow-md transition-shadow"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-4">
                          {pet.photo_url ? (
                            <button
                              onClick={() => setLightboxPhoto(pet.photo_url)}
                              className="w-14 h-14 rounded-xl overflow-hidden flex-shrink-0 hover:opacity-90 transition-opacity cursor-pointer"
                            >
                              <Image
                                src={pet.photo_url}
                                alt={pet.name}
                                width={56}
                                height={56}
                                className="w-full h-full object-cover"
                              />
                            </button>
                          ) : (
                            <div className="w-14 h-14 bg-orange-100 rounded-xl flex items-center justify-center flex-shrink-0">
                              <span className="text-2xl">🐕</span>
                            </div>
                          )}
                          <div>
                            <h3 className="font-semibold text-gray-900">{pet.name}</h3>
                            <p className="text-sm text-gray-500">
                              {pet.breed || t('dashboard.breedNotSpecified')}
                              {pet.age ? `, ${pet.age} ${t('dashboard.years')}` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => openEditPetModal(pet)}
                            className="p-2 text-gray-400 hover:text-primary-500 hover:bg-orange-50 rounded-lg transition-colors"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleDeletePet(pet.id)}
                            className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Profile Tab */}
          {activeTab === 'profile' && (
            <div>
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-xl font-bold text-gray-900">
                  {t('dashboard.profile')}
                </h2>
                <button
                  onClick={openProfileModal}
                  className="flex items-center gap-2 px-4 py-2 gradient-primary rounded-xl hover:opacity-90 transition-all"
                >
                  <Edit2 className="w-4 h-4" />
                  {t('dashboard.editProfile')}
                </button>
              </div>

              <div className="space-y-4 max-w-md">
                <div className="flex items-center gap-4 p-4 bg-gray-50 rounded-xl">
                  <User className="w-5 h-5 text-gray-400" />
                  <div>
                    <p className="text-sm text-gray-500">{t('booking.yourName')}</p>
                    <p className="font-medium text-gray-900">
                      {profile?.full_name || '-'}
                    </p>
                  </div>
                </div>

                <div className={`flex items-center gap-4 p-4 rounded-xl ${profile?.phone ? 'bg-gray-50' : 'bg-orange-50 border border-orange-100'}`}>
                  <Phone className={`w-5 h-5 ${profile?.phone ? 'text-gray-400' : 'text-orange-400'}`} />
                  <div className="flex-1">
                    <p className="text-sm text-gray-500">{t('booking.phone')}</p>
                    {profile?.phone ? (
                      <p className="font-medium text-gray-900">{profile.phone}</p>
                    ) : (
                      <button
                        onClick={openProfileModal}
                        className="text-sm text-orange-600 hover:text-orange-700 font-medium"
                      >
                        {t('dashboard.addPhone')} →
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-4 p-4 bg-gray-50 rounded-xl">
                  <svg className="w-5 h-5 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                  </svg>
                  <div>
                    <p className="text-sm text-gray-500">Email</p>
                    <p className="font-medium text-gray-900">{user.email}</p>
                  </div>
                </div>

                {/* Telegram Connection */}
                <div className={`flex items-center gap-4 p-4 rounded-xl ${
                  profile?.telegram_user_id
                    ? 'bg-blue-50 border border-blue-100'
                    : 'bg-gradient-to-r from-blue-50 to-cyan-50 border border-blue-100'
                }`}>
                  <MessageCircle className={`w-5 h-5 ${profile?.telegram_user_id ? 'text-blue-500' : 'text-blue-400'}`} />
                  <div className="flex-1">
                    <p className="text-sm text-gray-500">{t('dashboard.telegramNotifications')}</p>
                    {profile?.telegram_user_id ? (
                      <p className="font-medium text-blue-600 flex items-center gap-1">
                        <CheckCircle2 className="w-4 h-4" />
                        {t('dashboard.telegramConnected')}
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={handleConnectTelegram}
                        disabled={connectingTelegram}
                        className="inline-flex items-center gap-1.5 text-sm text-blue-600 hover:text-blue-700 disabled:text-blue-300 font-medium mt-0.5"
                      >
                        {t('dashboard.connectTelegram')}
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Pet Modal */}
      <Modal
        isOpen={showPetModal}
        onClose={() => setShowPetModal(false)}
        title={editingPet ? t('dashboard.editPet') : t('dashboard.addPet')}
      >
        <div className="space-y-4">
          {error && (
            <div className="p-3 bg-red-50 text-red-600 rounded-lg text-sm">{error}</div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {t('booking.petName')} *
            </label>
            <input
              type="text"
              value={petForm.name}
              onChange={(e) => setPetForm({ ...petForm, name: e.target.value })}
              className="w-full px-4 py-2 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary-500 focus:border-transparent"
              placeholder={t('booking.petNamePlaceholder')}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {t('booking.petBreed')}
            </label>
            <input
              type="text"
              value={petForm.breed}
              onChange={(e) => setPetForm({ ...petForm, breed: e.target.value })}
              className="w-full px-4 py-2 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary-500 focus:border-transparent"
              placeholder={t('booking.petBreedPlaceholder')}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {t('booking.petAge')}
            </label>
            <input
              type="number"
              min="0"
              max="30"
              value={petForm.age}
              onChange={(e) => setPetForm({ ...petForm, age: e.target.value })}
              className="w-full px-4 py-2 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary-500 focus:border-transparent"
              placeholder="0"
            />
          </div>

          {/* Photo upload (only for existing pets) */}
          {editingPet && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                {t('dashboard.petPhoto')}
              </label>
              <div className="flex items-center gap-4">
                {editingPet.photo_url ? (
                  <button
                    type="button"
                    onClick={() => setLightboxPhoto(editingPet.photo_url)}
                    className="w-20 h-20 rounded-xl overflow-hidden hover:opacity-90 transition-opacity"
                  >
                    <Image
                      src={editingPet.photo_url}
                      alt={editingPet.name}
                      width={80}
                      height={80}
                      className="w-full h-full object-cover"
                    />
                  </button>
                ) : (
                  <div className="w-20 h-20 bg-gray-100 rounded-xl flex items-center justify-center">
                    <ImageIcon className="w-8 h-8 text-gray-300" />
                  </div>
                )}
                <label className="flex-1">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file && editingPet) {
                        handlePhotoUpload(editingPet.id, file);
                      }
                      e.target.value = '';
                    }}
                    disabled={uploadingPhoto}
                  />
                  <span className="flex items-center justify-center gap-2 px-4 py-2 border border-gray-200 text-gray-600 rounded-xl hover:bg-gray-50 transition-colors cursor-pointer">
                    {uploadingPhoto ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        {t('common.loading')}
                      </>
                    ) : (
                      <>
                        <Camera className="w-4 h-4" />
                        {t('dashboard.uploadPhoto')}
                      </>
                    )}
                  </span>
                </label>
              </div>
              <p className="text-xs text-gray-400 mt-1">JPEG, PNG, WebP. Max 5MB</p>
            </div>
          )}

          <div className="flex gap-3 pt-4">
            <button
              onClick={() => setShowPetModal(false)}
              className="flex-1 px-4 py-2 border border-gray-200 text-gray-600 rounded-xl hover:bg-gray-50 transition-colors"
            >
              {t('common.cancel')}
            </button>
            <button
              onClick={handleSavePet}
              disabled={loading}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2 gradient-primary rounded-xl hover:opacity-90 transition-all disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              {t('common.save')}
            </button>
          </div>
        </div>
      </Modal>

      {/* Profile Modal */}
      <Modal
        isOpen={showProfileModal}
        onClose={() => setShowProfileModal(false)}
        title={t('dashboard.editProfile')}
      >
        <div className="space-y-4">
          {error && (
            <div className="p-3 bg-red-50 text-red-600 rounded-lg text-sm">{error}</div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {t('booking.yourName')} *
            </label>
            <input
              type="text"
              value={profileForm.fullName}
              onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
              className="w-full px-4 py-2 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary-500 focus:border-transparent"
              placeholder={t('booking.yourNamePlaceholder')}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {t('booking.phone')} *
            </label>
            <input
              type="tel"
              value={profileForm.phone}
              onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
              className="w-full px-4 py-2 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary-500 focus:border-transparent"
              placeholder="+995 555 123 456"
            />
          </div>

          <div className="flex gap-3 pt-4">
            <button
              onClick={() => setShowProfileModal(false)}
              className="flex-1 px-4 py-2 border border-gray-200 text-gray-600 rounded-xl hover:bg-gray-50 transition-colors"
            >
              {t('common.cancel')}
            </button>
            <button
              onClick={handleSaveProfile}
              disabled={loading}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2 gradient-primary rounded-xl hover:opacity-90 transition-all disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              {t('common.save')}
            </button>
          </div>
        </div>
      </Modal>

      {/* Photo Lightbox */}
      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightboxPhoto(null)}
        >
          <button
            onClick={() => setLightboxPhoto(null)}
            className="absolute top-4 right-4 p-2 text-white hover:bg-white/20 rounded-full transition-colors"
          >
            <X className="w-8 h-8" />
          </button>
          <div
            className="relative max-w-3xl max-h-[80vh] rounded-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <Image
              src={lightboxPhoto}
              alt="Pet photo"
              width={800}
              height={800}
              className="max-w-full max-h-[80vh] object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
