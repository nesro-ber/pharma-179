import React, { useState, useMemo, useEffect, lazy, Suspense, useCallback } from 'react';
import { ShoppingBag, Plus, Edit3, Building2, ChevronDown, Loader2, MapPin, Shield } from 'lucide-react';
import { Product, FilterState, Pharmacy, LocationState } from './lib/types';
import { DocumentSnapshot } from 'firebase/firestore';
import { useFirebaseAuth } from './hooks/useFirebaseAuth';
import { useDebounce } from './hooks/useDebounce';
import { usePharmacyCache } from './hooks/usePharmacyCache';
import { useOptimizedFilters } from './hooks/useOptimizedFilters';
import { logOut } from './lib/firebase';
import { searchMatch } from './utils/searchUtils';
import { analyticsService } from './services/analyticsService';
import { getAllPharmacies, getProducts, addProduct, updateProduct, deleteProduct, deleteAllPharmacyProducts, removeDuplicateProducts } from './services/apiService';
import { getCurrentLocation, calculateDistance, extractCoordinatesFromUrl, extractLocationFromUrl, geocodeAddress } from './utils/locationUtils';
import SearchBar from './components/SearchBar';
import FilterBar from './components/FilterBar';
import ProductCard from './components/ProductCard';
import PharmacyCard from './components/PharmacyCard';
import PharmacyLogo from './components/PharmacyLogo';
import PerformanceIndicator from './components/PerformanceIndicator';

// Lazy load heavy components for better performance
const AddProductForm = lazy(() => import('./components/AddProductForm'));
const EditProductForm = lazy(() => import('./components/EditProductForm'));
const FirebaseLoginForm = lazy(() => import('./components/FirebaseLoginForm'));
const ProductDetailModal = lazy(() => import('./components/ProductDetailModal'));
const Footer = lazy(() => import('./components/Footer'));
const MostSearchedProducts = lazy(() => import('./components/MostSearchedProducts'));
const LabMostSearchedProducts = lazy(() => import('./components/LabMostSearchedProducts'));
const AdminPage = lazy(() => import('./components/AdminPage'));





function App() {
  const [products, setProducts] = useState<Product[]>([]);
  const [pharmacies, setPharmacies] = useState<Pharmacy[]>([]);
  const [selectedPharmacy, setSelectedPharmacy] = useState<Pharmacy | null>(null);
  // Using Firebase authentication
  const authState = useFirebaseAuth();
  const { getCachedPharmacy, setCachedPharmacy } = usePharmacyCache();
  const [showLoginForm, setShowLoginForm] = useState(false);
  const [showAddProductForm, setShowAddProductForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [showAdminPage, setShowAdminPage] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [fromCategory, setFromCategory] = useState(false);
  const [filters, setFilters] = useState<FilterState>({
    searchTerm: '',
    selectedType: 'Tous',
    selectedLaboratory: 'Tous',
    searchMode: 'medicament',
    sortByLocation: false
  });

  // Debounce search term to reduce API calls
  const debouncedSearchTerm = useDebounce(filters.searchTerm, 500);

  // Google-style pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingPage, setLoadingPage] = useState(false);
  const [usePagination] = useState(true); // Always use pagination for performance
  const PAGE_SIZE = 12;

  // Location state
  const [userLocation, setUserLocation] = useState<LocationState>({
    latitude: null,
    longitude: null,
    permission: 'unknown'
  });
  const [loadingLocation, setLoadingLocation] = useState(false);
  
  // Loading states for better UX
  const [loadingPharmacies, setLoadingPharmacies] = useState(false);
  const [loadingProducts, setLoadingProducts] = useState(false);


  // Load initial data
  useEffect(() => {
    loadAllProducts();
    requestLocationPermission();
  }, []);


  // Load pharmacies when search mode changes to pharmacy or automatically sort by location if available
  useEffect(() => {
    if (filters.searchMode === 'pharmacie' || (userLocation.latitude && userLocation.longitude)) {
      loadPharmacies();
    }
  }, [filters.searchMode, userLocation.latitude, userLocation.longitude]);

  const loadPharmacies = async () => {
    if (loadingPharmacies) return; // Prevent multiple simultaneous calls
    setLoadingPharmacies(true);
    try {
      const allPharmacies = await getAllPharmacies();
      // Add location data to pharmacies using cache
      const pharmaciesWithLocation = await Promise.all(
        allPharmacies.map(async (pharmacy) => {
          // Check cache first
          const cachedPharmacy = getCachedPharmacy(pharmacy.id);
          if (cachedPharmacy) {
            // Calculate distance with current user location if available
            let distance = undefined;
            if (cachedPharmacy.latitude && cachedPharmacy.longitude && userLocation.latitude && userLocation.longitude) {
              distance = calculateDistance(
                { latitude: userLocation.latitude, longitude: userLocation.longitude },
                { latitude: cachedPharmacy.latitude, longitude: cachedPharmacy.longitude }
              );
            }
            return { ...cachedPharmacy, distance };
          }

          // Not in cache, process location data
          let coordinates = null;
          
          // PRIORITY 1: Try to extract coordinates from Google Maps URL
          if (pharmacy.googleMapsUrl) {
            console.log(`🔗 Google Maps URL for ${pharmacy.name}: ${pharmacy.googleMapsUrl}`);
            coordinates = extractCoordinatesFromUrl(pharmacy.googleMapsUrl);
            console.log(`📍 Extracted coordinates from URL for ${pharmacy.name}:`, coordinates);
          } else {
            console.log(`❌ No Google Maps URL for ${pharmacy.name}`);
          }
          
          // PRIORITY 2: If no coordinates from URL, try to extract location name from URL and geocode it
          if (!coordinates && pharmacy.googleMapsUrl) {
            const locationFromUrl = extractLocationFromUrl(pharmacy.googleMapsUrl);
            if (locationFromUrl) {
              console.log(`🗺️  Extracted location from URL for ${pharmacy.name}: "${locationFromUrl}"`);
              // Add Algeria to improve geocoding accuracy for Algerian locations
              const searchQuery = locationFromUrl.includes('Algeria') || locationFromUrl.includes('Alger') 
                ? locationFromUrl 
                : `${locationFromUrl}, Algeria`;
              console.log(`🔍 Geocoding: "${searchQuery}"`);
              coordinates = await geocodeAddress(searchQuery);
              console.log(`📍 Geocoded coordinates for ${pharmacy.name}:`, coordinates);
            }
          }
          
          // PRIORITY 3: Only use address as last resort (rate limited)
          if (!coordinates && pharmacy.address) {
            console.log(`📍 Last resort - using address for ${pharmacy.name}: "${pharmacy.address}"`);
            
            // Validate address before geocoding
            if (pharmacy.address.length < 5 || (!pharmacy.address.includes('Alger') && !pharmacy.address.includes('Algeria'))) {
              console.warn(`⚠️  Suspicious address for ${pharmacy.name}: "${pharmacy.address}" - skipping geocoding`);
              coordinates = null;
            } else {
              coordinates = await geocodeAddress(pharmacy.address);
              console.log(`📍 Geocoded coordinates from address for ${pharmacy.name}:`, coordinates);
            }
          }
          
          // PRIORITY 4: Use pharmacy name as fallback for missing/invalid URLs and addresses
          if (!coordinates) {
            console.log(`🏥 Fallback - using pharmacy name for ${pharmacy.name}`);
            // Clean up pharmacy name and add Algeria for better geocoding
            const cleanName = pharmacy.name.replace(/^(Pharmacie|Pharmacy)\s+/i, '').trim();
            const searchQuery = `${cleanName}, Algeria`;
            console.log(`🔍 Geocoding pharmacy name: "${searchQuery}"`);
            coordinates = await geocodeAddress(searchQuery);
            console.log(`📍 Coordinates from pharmacy name for ${pharmacy.name}:`, coordinates);
          }
          
          if (!coordinates) {
            console.warn(`❌ No valid coordinates found for ${pharmacy.name} after all attempts`);
          }
          
          // Validate coordinates are in Algeria (rough bounds: lat 18-38, lng -9-12)
          if (coordinates && (coordinates.latitude < 18 || coordinates.latitude > 38 || coordinates.longitude < -9 || coordinates.longitude > 12)) {
            console.warn(`⚠️  Coordinates for ${pharmacy.name} are outside Algeria bounds:`, coordinates);
            console.warn(`   Please check the Google Maps URL or address for this pharmacy`);
            coordinates = null;
          }
          
          // Calculate distance if user location is available
          let distance = undefined;
          if (coordinates && userLocation.latitude && userLocation.longitude) {
            distance = calculateDistance(
              { latitude: userLocation.latitude, longitude: userLocation.longitude },
              coordinates
            );
          }
          
          const pharmacyWithLocation = {
            ...pharmacy,
            latitude: coordinates?.latitude,
            longitude: coordinates?.longitude,
            distance
          };

          // Cache the result (without distance as it's user-specific)
          setCachedPharmacy({
            ...pharmacy,
            latitude: coordinates?.latitude,
            longitude: coordinates?.longitude
          });
          
          return pharmacyWithLocation;
        })
      );
      
      setPharmacies(pharmaciesWithLocation);
    } catch (error) {
      console.error('Error loading pharmacies:', error);
      setPharmacies([]);
    } finally {
      setLoadingPharmacies(false);
    }
  };

  // Request user location permission
  const requestLocationPermission = async () => {
    if (!navigator.geolocation) {
      console.log('Geolocation not supported by browser');
      setUserLocation(prev => ({ ...prev, permission: 'denied' }));
      return;
    }

    try {
      setLoadingLocation(true);
      console.log('Requesting user location...');
      const position = await getCurrentLocation();
      console.log('Location obtained:', position);
      setUserLocation({
        latitude: position.latitude,
        longitude: position.longitude,
        permission: 'granted'
      });
    } catch (error: any) {
      console.error('Error getting location:', error);
      // Check specific error types for better user feedback
      if (error?.code === 1) {
        console.log('User denied location permission');
        setUserLocation(prev => ({ ...prev, permission: 'denied' }));
      } else if (error?.code === 2) {
        console.log('Location unavailable');
        setUserLocation(prev => ({ ...prev, permission: 'denied' }));
      } else if (error?.code === 3) {
        console.log('Location request timeout');
        setUserLocation(prev => ({ ...prev, permission: 'denied' }));
      } else {
        console.log('Unknown location error');
        setUserLocation(prev => ({ ...prev, permission: 'denied' }));
      }
    } finally {
      setLoadingLocation(false);
    }
  };

  // Toggle location-based sorting
  const handleLocationSortToggle = () => {
    setFilters(prev => ({ ...prev, sortByLocation: !prev.sortByLocation }));
  };

  // Handle manual location input
  const handleManualLocationChange = async (location: string) => {
    if (!location.trim()) return;
    
    try {
      setLoadingLocation(true);
      // Use geocoding to get coordinates from city name
      const coordinates = await geocodeAddress(location);
      if (coordinates) {
        setUserLocation({
          latitude: coordinates.latitude,
          longitude: coordinates.longitude,
          permission: 'granted'
        });
        // Enable location sorting when manual location is set
        setFilters(prev => ({ ...prev, sortByLocation: true }));
      }
    } catch (error) {
      console.error('Error geocoding manual location:', error);
    } finally {
      setLoadingLocation(false);
    }
  };

  const loadAllProducts = async (page = 1) => {
    if (loadingPage) return; // Prevent multiple calls
    setLoadingPage(true);
    try {
      // For now, load all products and paginate client-side
      const result = await getProducts(undefined, PAGE_SIZE * 50); // Get larger batch
      const allProducts = result.products;
      
      // Calculate pagination
      const totalCount = allProducts.length;
      const pages = Math.ceil(totalCount / PAGE_SIZE);
      const startIndex = (page - 1) * PAGE_SIZE;
      const endIndex = startIndex + PAGE_SIZE;
      const pageProducts = allProducts.slice(startIndex, endIndex);
      
      setProducts(pageProducts);
      setTotalPages(pages);
      setCurrentPage(page);
    } catch (error) {
      console.error('Error loading products:', error);
      setProducts([]);
      setTotalPages(1);
      setCurrentPage(1);
    } finally {
      setLoadingPage(false);
    }
  };

  const loadPharmacyProducts = async (pharmacyId: string, page = 1) => {
    try {
      setLoadingPage(true);
      // Load all pharmacy products and paginate client-side
      const result = await getProducts(pharmacyId, PAGE_SIZE * 50); // Get larger batch
      const allProducts = result.products;
      
      // Calculate pagination
      const totalCount = allProducts.length;
      const pages = Math.ceil(totalCount / PAGE_SIZE);
      const startIndex = (page - 1) * PAGE_SIZE;
      const endIndex = startIndex + PAGE_SIZE;
      const pageProducts = allProducts.slice(startIndex, endIndex);
      
      setProducts(pageProducts);
      setTotalPages(pages);
      setCurrentPage(page);
    } catch (error) {
      console.error('Error loading pharmacy products:', error);
      setProducts([]);
      setTotalPages(1);
      setCurrentPage(1);
    } finally {
      setLoadingPage(false);
    }
  };

  const handlePageChange = async (page: number) => {
    if (page === currentPage || loadingPage) return;

    try {
      let pharmacyId: string | undefined;
      
      if (authState.isAuthenticated && !selectedPharmacy && authState.userType !== 'grossiste' && authState.userType !== 'labo') {
        pharmacyId = authState.pharmacy?.id;
      } else if (selectedPharmacy) {
        pharmacyId = selectedPharmacy.id;
      }

      if (pharmacyId) {
        await loadPharmacyProducts(pharmacyId, page);
      } else {
        await loadAllProducts(page);
      }
    } catch (error) {
      console.error('Error loading page:', error);
    }
  };

  // Use optimized filtering hook with automatic location sorting
  const { filteredProducts, filteredPharmacies } = useOptimizedFilters(
    products,
    pharmacies,
    {
      searchTerm: debouncedSearchTerm,
      selectedType: filters.selectedType,
      selectedLaboratory: filters.selectedLaboratory,
      sortByLocation: userLocation.latitude && userLocation.longitude ? true : false // Auto sort by location if available
    },
    {
      isAuthenticated: authState.isAuthenticated,
      userType: authState.userType,
      pharmacy: authState.pharmacy
    },
    selectedPharmacy,
    userLocation
  );

  const handleAddProduct = async (productData: Omit<Product, 'id'>) => {
    if (!authState.pharmacy || authState.userType === 'grossiste' || authState.userType === 'labo') return;
    
    try {
      const productToAdd = {
        ...productData,
        pharmacyId: authState.pharmacy.id,
        pharmacyLocation: `${authState.pharmacy.name} - ${authState.pharmacy.address}`,
        phoneNumber: authState.pharmacy.phoneNumber,
        googleMapsUrl: authState.pharmacy.googleMapsUrl
      };
      
      const newProduct = await addProduct(productToAdd);
      if (newProduct) {
        setProducts(prev => [newProduct, ...prev]);
        console.log('Product added to Firebase:', newProduct.name);
      } else {
        throw new Error('Failed to create product in Firebase');
      }
    } catch (error) {
      console.error('Error adding product:', error);
      alert('Erreur lors de l\'ajout du produit. Veuillez réessayer.');
    }
  };

  const handleEditProduct = async (updatedProduct: Product) => {
    try {
      await updateProduct(updatedProduct.id, updatedProduct);
      setProducts(prev => prev.map(product => 
        product.id === updatedProduct.id ? updatedProduct : product
      ));
      setEditingProduct(null);
    } catch (error) {
      console.error('Error updating product:', error);
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    if (window.confirm('Êtes-vous sûr de vouloir supprimer ce produit ?')) {
      try {
        await deleteProduct(productId);
        setProducts(prev => prev.filter(product => product.id !== productId));
        // Close modal if the deleted product was being viewed
        if (selectedProduct?.id === productId) {
          setSelectedProduct(null);
        }
      } catch (error) {
        console.error('Error deleting product:', error);
      }
    }
  };

  const handleDeleteAllProducts = async () => {
    if (!authState.pharmacy) return;
    
    const userProducts = products.filter(p => p.pharmacyId === authState.pharmacy?.id);
    if (userProducts.length === 0) {
      alert('Vous n\'avez aucun produit à supprimer.');
      return;
    }

    if (window.confirm(`Êtes-vous sûr de vouloir supprimer TOUS vos ${userProducts.length} produits ? Cette action est irréversible.`)) {
      try {
        // First remove any duplicates to ensure clean deletion
        console.log('Removing duplicates before deletion...');
        await removeDuplicateProducts(authState.pharmacy.id);
        
        // Then delete all products
        await deleteAllPharmacyProducts(authState.pharmacy.id);
        
        // Force reload products to ensure clean state
        setProducts([]);
        setTotalPages(1);
        setCurrentPage(1);
        
        // Reload fresh data
        await loadPharmacyProducts(authState.pharmacy.id, 1);
        
        // Close modals if open
        setSelectedProduct(null);
        setEditingProduct(null);
        console.log('Tous les produits ont été supprimés');
      } catch (error) {
        console.error('Error deleting all products:', error);
        alert('Erreur lors de la suppression des produits. Veuillez réessayer.');
      }
    }
  };

  const handleSearchChange = useCallback((searchTerm: string) => {
    setFilters(prev => ({ ...prev, searchTerm }));
  }, []);

  const handleTypeChange = useCallback((selectedType: string) => {
    setFilters(prev => ({ ...prev, selectedType }));
  }, []);

  const handleSearchModeChange = (searchMode: 'medicament' | 'pharmacie') => {
    // If user is authenticated as pharmacy owner (not grossiste/labo), force medicament search mode
    if (authState.isAuthenticated && !selectedPharmacy && authState.userType === 'pharmacy') {
      setFilters(prev => ({ ...prev, searchMode: 'medicament', searchTerm: '' }));
      return;
    }
    
    setFilters(prev => ({ ...prev, searchMode, searchTerm: '' }));
    // Only reset selected pharmacy when switching to pharmacy search mode
    if (searchMode === 'pharmacie') {
      setSelectedPharmacy(null);
    }
  };

  const handleLogout = async () => {
    // Reset all states when logging out  
    await logOut();
    setFilters({ searchTerm: '', selectedType: 'Tous', selectedLaboratory: 'Tous', searchMode: 'medicament', sortByLocation: false });
    setSelectedProduct(null);
    setEditingProduct(null);
    setShowLoginForm(false);
  };



  const handlePharmacyClick = async (pharmacy: Pharmacy) => {
    console.log('Clicking pharmacy:', pharmacy.name, 'ID:', pharmacy.id);
    setSelectedPharmacy(pharmacy);
    setFilters(prev => ({ ...prev, searchMode: 'medicament', searchTerm: '', selectedType: 'Tous', selectedLaboratory: 'Tous' }));
    
    // Load all products first, then filter will be applied automatically
    await loadAllProducts(1);
    
    console.log('Pharmacy selected successfully. Products will be filtered.');
  };

  const handleBackToPharmacies = () => {
    setSelectedPharmacy(null);
    setFilters(prev => ({ ...prev, searchMode: 'pharmacie', searchTerm: '', selectedType: 'Tous', selectedLaboratory: 'Tous' }));
    loadAllProducts(); // Reset to all products
    loadPharmacies(); // Reload pharmacies list
  };

  // Calculate totals based on current view
  const relevantProducts = authState.isAuthenticated && !selectedPharmacy && authState.userType !== 'grossiste'
    ? products.filter(p => p.pharmacyId === authState.pharmacy?.id)
    : selectedPharmacy
    ? products.filter(p => p.pharmacyId === selectedPharmacy.id)
    : products;
    
  const totalInStock = relevantProducts.filter(p => p.inStock).length;
  const totalProducts = relevantProducts.length;

  const handleLogoClick = () => {
    // Reset filters and close any open modals
    setFilters({ searchTerm: '', selectedType: 'Tous', selectedLaboratory: 'Tous', searchMode: 'medicament', sortByLocation: false });
    setSelectedProduct(null);
    setEditingProduct(null);
    setShowLoginForm(false);
    setSelectedPharmacy(null);
    loadAllProducts(); // Reset to all products
  };

  // Show admin page if requested
  if (showAdminPage) {
    return (
      <Suspense fallback={<div className="flex items-center justify-center h-screen"><Loader2 className="h-8 w-8 animate-spin text-green-500" /></div>}>
        <AdminPage onBack={() => setShowAdminPage(false)} />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 via-white to-blue-50 relative">
      {/* Responsive Header */}
      <header className="bg-white/90 backdrop-blur-sm shadow-lg border-b border-green-100 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Mobile Header */}
          <div className="flex items-center justify-between py-4 md:hidden">
            <div className="flex items-center gap-2">
              <div 
                className="bg-gradient-to-br from-green-500 to-green-600 p-2 rounded-lg shadow-lg cursor-pointer hover:shadow-xl transition-shadow duration-200"
                onClick={handleLogoClick}
              >
                <PharmacyLogo className="h-6 w-6 text-white" />
              </div>
              <div 
                className="cursor-pointer"
                onClick={handleLogoClick}
              >
                <h1 className="text-lg font-bold bg-gradient-to-r from-green-600 to-green-700 bg-clip-text text-transparent">
                  Pharma Digital
                </h1>
              </div>
            </div>
            
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1 text-xs text-gray-600">
                <ShoppingBag className="h-3 w-3" />
                <span>{totalProducts}</span>
              </div>
              {authState.isAuthenticated ? (
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleLogout}
                    className="bg-gradient-to-r from-red-500 to-red-600 text-white p-2 rounded-lg hover:from-red-600 hover:to-red-700 transition-all duration-200 shadow-md"
                    title="Se déconnecter"
                  >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                    </svg>
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setShowLoginForm(true)}
                  className="bg-gradient-to-r from-blue-500 to-blue-600 text-white px-3 py-2 rounded-lg hover:from-blue-600 hover:to-blue-700 transition-all duration-200 text-xs font-medium shadow-md"
                >
                  Connexion
                </button>
              )}
            </div>
          </div>

          {/* Desktop Header */}
          <div className="hidden md:flex items-center justify-between py-6">
            <div className="flex items-center gap-3">
              <div 
                className="bg-gradient-to-br from-green-500 to-green-600 p-3 rounded-xl shadow-lg cursor-pointer hover:shadow-xl transition-shadow duration-200"
                onClick={handleLogoClick}
              >
                <PharmacyLogo className="h-8 w-8 text-white" />
              </div>
              <div 
                className="cursor-pointer"
                onClick={handleLogoClick}
              >
                <div className="flex items-center gap-3">
                  <h1 className="text-3xl font-bold bg-gradient-to-r from-green-600 to-green-700 bg-clip-text text-transparent">
                    Pharma Digital
                  </h1>
                  <span className="relative">
                    <span className="bg-gradient-to-r from-green-500 to-green-600 text-white text-xs font-bold px-2.5 py-1 rounded-full shadow-lg">
                      BETA
                    </span>
                    <span className="absolute -top-1 -right-1 w-2 h-2 bg-gradient-to-r from-green-400 to-green-500 rounded-full animate-bounce"></span>
                  </span>
                </div>
                <p className="text-green-600/80 italic font-medium">La pharmacie à être numérique</p>
              </div>
            </div>
            
            <div className="flex items-center gap-6">
              {authState.isAuthenticated ? (
                <div className="flex items-center gap-4">
                  <span className="text-sm text-gray-600 hidden lg:block">
                    Connecté en tant que <span className="font-medium">{authState.pharmacy?.name}</span>
                  </span>
                  <span className="text-sm text-gray-600 lg:hidden">
                    {authState.pharmacy?.name}
                  </span>
                  <span className="text-xs text-gray-600 sm:hidden">
                    {authState.pharmacy?.name}
                  </span>
                  <div className="flex items-center gap-2">
                  </div>
                  <button
                    onClick={handleLogout}
                    className="bg-gradient-to-r from-red-500 to-red-600 text-white px-3 lg:px-4 py-2.5 rounded-lg hover:from-red-600 hover:to-red-700 transition-all duration-200 flex items-center gap-2 font-medium shadow-md hover:shadow-lg text-sm"
                  >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                    </svg>
                    <span className="hidden lg:inline">Se déconnecter</span>
                    <span className="lg:hidden">Sortir</span>
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setShowLoginForm(true)}
                  className="bg-gradient-to-r from-blue-500 to-blue-600 text-white px-4 lg:px-6 py-2.5 rounded-lg hover:from-blue-600 hover:to-blue-700 transition-all duration-200 flex items-center gap-2 font-medium shadow-md hover:shadow-lg text-sm lg:text-base"
                >
                  <span className="hidden sm:inline">Connexion Pharmacie</span>
                  <span className="sm:hidden">Connexion</span>
                </button>
              )}
              
              {authState.isAuthenticated && authState.userType !== 'labo' && (
                <div className="flex items-center gap-4 lg:gap-6 text-sm text-gray-600">
                  <div className="flex items-center gap-2">
                    <ShoppingBag className="h-4 w-4" />
                    <span className="hidden sm:inline">{totalProducts} produits</span>
                    <span className="sm:hidden">{totalProducts}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></div>
                    <span className="hidden sm:inline">{totalInStock} en stock</span>
                    <span className="sm:hidden">{totalInStock}</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Selected Pharmacy Header */}
        {selectedPharmacy && (
          <div className="bg-gradient-to-r from-blue-50 to-green-50 border border-blue-200 rounded-xl p-6 mb-8">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-blue-800 mb-2">
                  {selectedPharmacy.name}
                </h2>
                <p className="text-blue-700 mb-2">{selectedPharmacy.address}</p>
                <div className="flex items-center gap-4 text-sm">
                  <a href={`tel:${selectedPharmacy.phoneNumber}`} className="text-blue-600 hover:text-blue-700">
                    📞 {selectedPharmacy.phoneNumber}
                  </a>
                  {selectedPharmacy.googleMapsUrl && (
                    <a href={selectedPharmacy.googleMapsUrl} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:text-blue-700">
                      🗺️ Voir sur Google Maps
                    </a>
                  )}
                </div>
              </div>
              <button
                onClick={handleBackToPharmacies}
                className="bg-blue-500 text-white px-4 py-2 rounded-lg hover:bg-blue-600 transition-colors"
              >
                ← Retour aux pharmacies
              </button>
            </div>
          </div>
        )}

        {/* Dashboard Header */}
        {authState.isAuthenticated && !selectedPharmacy && (
          <div className="bg-gradient-to-r from-green-50 to-blue-50 border border-green-200 rounded-xl p-4 sm:p-6 mb-8">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="flex-1">
                <h2 className="text-xl sm:text-2xl font-bold text-green-800 mb-2">
                  {authState.pharmacy?.accountType === 'grossiste' ? (
                    <>Espace Grossiste - {authState.pharmacy?.name}</>
                  ) : authState.pharmacy?.accountType === 'labo' ? (
                    <>Espace Laboratoire - {authState.pharmacy?.name}</>
                  ) : (
                    <>Tableau de bord - {authState.pharmacy?.name}</>
                  )}
                </h2>
                <p className="text-green-700 text-sm sm:text-base">
                  {authState.pharmacy?.accountType === 'grossiste' ? (
                    'Recherchez et filtrez les produits par laboratoire'
                  ) : authState.pharmacy?.accountType === 'labo' ? (
                    'Consultez vos produits et leurs statistiques de consultation'
                  ) : (
                    'Gérez vos médicaments et consultez vos statistiques'
                  )}
                </p>
              </div>
              {authState.userType !== 'grossiste' && authState.userType !== 'labo' && (
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 sm:gap-6">
                  {/* Stats */}
                  <div className="flex items-center gap-3 sm:gap-6 text-xs sm:text-sm">
                    <div className="text-center">
                      <div className="text-lg sm:text-2xl font-bold text-green-600">{totalProducts}</div>
                      <div className="text-green-700">Produits</div>
                    </div>
                    <div className="text-center">
                      <div className="text-lg sm:text-2xl font-bold text-blue-600">{totalInStock}</div>
                      <div className="text-blue-700">En stock</div>
                    </div>
                    <div className="text-center">
                      <div className="text-lg sm:text-2xl font-bold text-orange-600">{totalProducts - totalInStock}</div>
                      <div className="text-orange-700">Rupture</div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 w-full sm:w-auto">
                    {/* Add Product Button - Always visible for pharmacy users */}
                    <button
                      onClick={() => setShowAddProductForm(true)}
                      className="bg-gradient-to-r from-green-500 to-green-600 text-white px-3 sm:px-4 py-2 sm:py-2.5 rounded-lg hover:from-green-600 hover:to-green-700 transition-all duration-200 shadow-md hover:shadow-lg text-xs sm:text-sm flex items-center justify-center gap-2 font-medium"
                      title="Ajouter un nouveau produit"
                    >
                      <Plus className="h-4 w-4" />
                      <span className="sm:inline">Ajouter</span>
                    </button>

                    {totalProducts > 0 && (
                      <button
                        onClick={handleDeleteAllProducts}
                        className="bg-gradient-to-r from-red-500 to-red-600 text-white px-3 sm:px-4 py-2 sm:py-2.5 rounded-lg hover:from-red-600 hover:to-red-700 transition-all duration-200 shadow-md hover:shadow-lg text-xs sm:text-sm flex items-center justify-center gap-2 font-medium"
                        title="Supprimer tous vos produits"
                      >
                        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                        <span className="sm:inline">Supprimer tout</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Lab Analytics Section - Show for laboratory users ABOVE search bar (only when not viewing specific pharmacy) */}
        {authState.userType === 'labo' && authState.pharmacy?.laboratoryName && !selectedPharmacy && (
          <div className="mb-8">
            <Suspense fallback={<div className="bg-gray-100 rounded-xl h-32 animate-pulse" />}>
              <LabMostSearchedProducts 
                laboratoryName={authState.pharmacy.laboratoryName}
                allProducts={products}
              />
            </Suspense>
          </div>
        )}

        {/* Analytics Section - Show for grossiste users ABOVE search bar (only when not viewing specific pharmacy) */}
        {authState.userType === 'grossiste' && !selectedPharmacy && (
          <div className="mb-8">
            <Suspense fallback={<div className="bg-gray-100 rounded-xl h-32 animate-pulse" />}>
              <MostSearchedProducts />
            </Suspense>
          </div>
        )}

        {/* Main Page Categories or Search */}
        {!authState.isAuthenticated && !selectedPharmacy && !showSearch ? (
          /* Category Icons and Product Previews for non-logged users */
          <div className="mb-8 space-y-12">
            {/* Category Icons */}
            <div className="text-center">
              <h2 className="text-xl md:text-2xl font-bold text-gray-800 mb-6 md:mb-8">Explorez nos produits par catégorie</h2>
              <div className="grid grid-cols-3 gap-3 md:gap-6 max-w-lg md:max-w-2xl mx-auto">
                {/* Pharmaceutique */}
                <div 
                  className="flex flex-col items-center p-3 md:p-6 bg-gradient-to-br from-green-50 to-green-100 rounded-xl md:rounded-2xl cursor-pointer hover:shadow-lg transition-all duration-200 border-2 border-transparent hover:border-green-200"
                  onClick={() => {
                    setFilters(prev => ({ ...prev, selectedType: 'Pharmaceutique', searchTerm: '', searchMode: 'medicament' }));
                    setShowSearch(true);
                    setFromCategory(true);
                  }}
                >

                  <h3 className="text-sm md:text-base font-semibold text-green-800">Pharma</h3>
                </div>

                {/* Parapharma */}
                <div 
                  className="flex flex-col items-center p-3 md:p-6 bg-gradient-to-br from-blue-50 to-blue-100 rounded-xl md:rounded-2xl cursor-pointer hover:shadow-lg transition-all duration-200 border-2 border-transparent hover:border-blue-200"
                  onClick={() => {
                    setFilters(prev => ({ ...prev, selectedType: 'Parapharma', searchTerm: '', searchMode: 'medicament' }));
                    setShowSearch(true);
                    setFromCategory(true);
                  }}
                >

                  <h3 className="text-sm md:text-base font-semibold text-blue-800">Parapharma</h3>
                </div>

                {/* Cosmétique */}
                <div 
                  className="flex flex-col items-center p-3 md:p-6 bg-gradient-to-br from-pink-50 to-pink-100 rounded-xl md:rounded-2xl cursor-pointer hover:shadow-lg transition-all duration-200 border-2 border-transparent hover:border-pink-200"
                  onClick={() => {
                    setFilters(prev => ({ ...prev, selectedType: 'Cosmétique', searchTerm: '', searchMode: 'medicament' }));
                    setShowSearch(true);
                    setFromCategory(true);
                  }}
                >

                  <h3 className="text-sm md:text-base font-semibold text-pink-800">Cosmétique</h3>
                </div>
              </div>

              {/* Search Button */}
              <button
                onClick={() => {
                  setShowSearch(true);
                  setFromCategory(false);
                }}
                className="mt-8 bg-gradient-to-r from-gray-600 to-gray-700 text-white px-8 py-3 rounded-full hover:from-gray-700 hover:to-gray-800 transition-all duration-200 shadow-lg hover:shadow-xl font-medium text-lg"
              >
                🔍 Recherche avancée
              </button>
            </div>

            {/* Product Previews by Category */}
            <div className="space-y-8">
              {['Pharmaceutique', 'Parapharma', 'Cosmétique'].map(category => {
                const categoryProducts = products.filter(p => p.type === category).slice(0, 8);
                if (categoryProducts.length === 0) return null;

                const getCategoryStyles = (cat: string) => {
                  switch (cat) {
                    case 'Pharmaceutique': 
                      return {
                        titleClass: 'text-xl font-bold text-green-800 flex items-center gap-2',
                        dotClass: 'w-3 h-3 bg-green-500 rounded-full',
                        buttonClass: 'text-green-600 hover:text-green-800 font-medium text-sm',
                        priceClass: 'text-sm font-bold text-green-600 mt-1'
                      };
                    case 'Parapharma': 
                      return {
                        titleClass: 'text-xl font-bold text-blue-800 flex items-center gap-2',
                        dotClass: 'w-3 h-3 bg-blue-500 rounded-full',
                        buttonClass: 'text-blue-600 hover:text-blue-800 font-medium text-sm',
                        priceClass: 'text-sm font-bold text-blue-600 mt-1'
                      };
                    case 'Cosmétique': 
                      return {
                        titleClass: 'text-xl font-bold text-pink-800 flex items-center gap-2',
                        dotClass: 'w-3 h-3 bg-pink-500 rounded-full',
                        buttonClass: 'text-pink-600 hover:text-pink-800 font-medium text-sm',
                        priceClass: 'text-sm font-bold text-pink-600 mt-1'
                      };
                    default: 
                      return {
                        titleClass: 'text-xl font-bold text-gray-800 flex items-center gap-2',
                        dotClass: 'w-3 h-3 bg-gray-500 rounded-full',
                        buttonClass: 'text-gray-600 hover:text-gray-800 font-medium text-sm',
                        priceClass: 'text-sm font-bold text-gray-600 mt-1'
                      };
                  }
                };

                const styles = getCategoryStyles(category);

                return (
                  <div key={category} className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className={styles.titleClass}>
                        <div className={styles.dotClass}></div>
                        {category}
                      </h3>
                      <button
                        onClick={() => {
                          setFilters(prev => ({ ...prev, selectedType: category, searchTerm: '', searchMode: 'medicament' }));
                          setShowSearch(true);
                          setFromCategory(true);
                        }}
                        className={styles.buttonClass}
                      >
                        Voir tout →
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7 gap-3">
                      {categoryProducts.map(product => (
                        <ProductCard 
                          key={product.id} 
                          product={product}
                          onClick={() => setSelectedProduct(product)}
                          compact={true}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          /* Regular Search and Filter - Show for logged users or when search is activated */
          <div className="mb-8">
            <SearchBar 
              searchTerm={filters.searchTerm}
              onSearchChange={handleSearchChange}
              searchMode={filters.searchMode}
              onSearchModeChange={handleSearchModeChange}
              hidePharmacySearch={
                // Hide for authenticated users (except when viewing specific pharmacy)
                (authState.isAuthenticated && !selectedPharmacy && (authState.userType === 'pharmacy' || authState.userType === 'labo' || authState.userType === 'grossiste')) ||
                // Hide when viewing specific pharmacy
                !!selectedPharmacy ||
                // Hide for non-logged users when coming from category selection (not from "Recherche avancée")
                (!authState.isAuthenticated && fromCategory)
              }
            />
            {filters.searchMode === 'medicament' && (
              <FilterBar 
                selectedType={filters.selectedType}
                selectedLaboratory={filters.selectedLaboratory}
                onTypeChange={handleTypeChange}
                onLaboratoryChange={(selectedLaboratory) => setFilters(prev => ({ ...prev, selectedLaboratory }))}
                userAccountType={authState.isAuthenticated ? (authState.userType === 'grossiste' ? 'grossiste' : authState.userType === 'labo' ? 'labo' : 'pharmacy') : 'guest'}
              />
            )}
            {!authState.isAuthenticated && showSearch && (
              <div className="mt-4 text-center">
                <button
                  onClick={() => {
                    setShowSearch(false);
                    setFromCategory(false);
                    setFilters(prev => ({ ...prev, searchTerm: '', selectedType: 'Tous' }));
                  }}
                  className="text-gray-600 hover:text-gray-800 font-medium text-sm"
                >
                  ← Retour aux catégories
                </button>
              </div>
            )}
          </div>
        )}

        {/* Results Summary - Only show when search is active */}
        {(authState.isAuthenticated || selectedPharmacy || showSearch) && (
          <div className="mb-6">
            {filters.searchMode === 'medicament' ? (
              <p className="text-gray-600">
                {authState.isAuthenticated && !selectedPharmacy && authState.userType === 'pharmacy' && 'Vos '}
                {authState.isAuthenticated && !selectedPharmacy && authState.userType === 'labo' && `Produits ${authState.pharmacy?.laboratoryName} - `}
                {selectedPharmacy && `${selectedPharmacy.name} - `}
                {filteredProducts.length} produit{filteredProducts.length !== 1 ? 's' : ''} trouvé{filteredProducts.length !== 1 ? 's' : ''}
                {filters.searchTerm && ` pour "${filters.searchTerm}"`}
                {filters.selectedType !== 'Tous' && ` dans la catégorie "${filters.selectedType}"`}
                {filters.selectedLaboratory !== 'Tous' && ` du laboratoire "${filters.selectedLaboratory}"`}
              </p>
            ) : (
              <p className="text-gray-600">
                {filteredPharmacies.length} pharmacie{filteredPharmacies.length !== 1 ? 's' : ''} trouvée{filteredPharmacies.length !== 1 ? 's' : ''}
                {filters.searchTerm && ` pour "${filters.searchTerm}"`}
              </p>
            )}
          </div>
        )}





        {/* Performance Indicator - Only show when search is active */}
        {(authState.isAuthenticated || selectedPharmacy || showSearch) && (
          <PerformanceIndicator 
            loadingProducts={loadingProducts}
            loadingPharmacies={loadingPharmacies}
            loadingMore={loadingPage}
            resultsCount={filters.searchMode === 'medicament' ? filteredProducts.length : filteredPharmacies.length}
            type={filters.searchMode === 'medicament' ? 'products' : 'pharmacies'}
          />
        )}

        {/* Content Grid - Only show when search is active */}
        {(authState.isAuthenticated || selectedPharmacy || showSearch) && (
          <>
            {filters.searchMode === 'medicament' ? (
          /* Products Grid */
          filteredProducts.length > 0 ? (
            <>
              <div className={`grid gap-4 sm:gap-6 ${
                fromCategory 
                  ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5' // Original smaller cards when coming from categories
                  : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4' // Bigger cards for explore mode
              }`}>
                {filteredProducts.map(product => (
                  <ProductCard 
                    key={product.id} 
                    product={product}
                    isOwner={authState.isAuthenticated && !selectedPharmacy && authState.userType === 'pharmacy' && product.pharmacyId === authState.pharmacy?.id}
                    onEdit={() => setEditingProduct(product)}
                    onDelete={() => handleDeleteProduct(product.id)}
                    onClick={() => setSelectedProduct(product)}
                  />
                ))}
              </div>

              {/* Google-style Pagination */}
              {totalPages > 1 && (
                <div className="flex justify-center items-center mt-8 space-x-2">
                  {/* Previous button */}
                  <button
                    onClick={() => handlePageChange(currentPage - 1)}
                    disabled={currentPage === 1 || loadingPage}
                    className="px-3 py-2 text-sm font-medium text-gray-500 bg-white border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Précédent
                  </button>

                  {/* Page numbers */}
                  {(() => {
                    const pages = [];
                    const startPage = Math.max(1, currentPage - 2);
                    const endPage = Math.min(totalPages, currentPage + 2);

                    // Add first page and ellipsis if needed
                    if (startPage > 1) {
                      pages.push(
                        <button
                          key={1}
                          onClick={() => handlePageChange(1)}
                          disabled={loadingPage}
                          className="px-3 py-2 text-sm font-medium text-gray-500 bg-white border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-50"
                        >
                          1
                        </button>
                      );
                      if (startPage > 2) {
                        pages.push(<span key="ellipsis1" className="text-gray-500">...</span>);
                      }
                    }

                    // Add visible pages
                    for (let i = startPage; i <= endPage; i++) {
                      pages.push(
                        <button
                          key={i}
                          onClick={() => handlePageChange(i)}
                          disabled={loadingPage}
                          className={`px-3 py-2 text-sm font-medium rounded-md disabled:opacity-50 ${
                            i === currentPage
                              ? 'text-blue-600 bg-blue-50 border border-blue-300'
                              : 'text-gray-500 bg-white border border-gray-300 hover:bg-gray-50'
                          }`}
                        >
                          {i}
                        </button>
                      );
                    }

                    // Add last page and ellipsis if needed
                    if (endPage < totalPages) {
                      if (endPage < totalPages - 1) {
                        pages.push(<span key="ellipsis2" className="text-gray-500">...</span>);
                      }
                      pages.push(
                        <button
                          key={totalPages}
                          onClick={() => handlePageChange(totalPages)}
                          disabled={loadingPage}
                          className="px-3 py-2 text-sm font-medium text-gray-500 bg-white border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-50"
                        >
                          {totalPages}
                        </button>
                      );
                    }

                    return pages;
                  })()}

                  {/* Next button */}
                  <button
                    onClick={() => handlePageChange(currentPage + 1)}
                    disabled={currentPage === totalPages || loadingPage}
                    className="px-3 py-2 text-sm font-medium text-gray-500 bg-white border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Suivant
                  </button>

                  {/* Loading indicator */}
                  {loadingPage && (
                    <div className="flex items-center ml-4">
                      <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                      <span className="ml-2 text-sm text-gray-500">Chargement...</span>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="text-center py-12">
              <div className="bg-gradient-to-br from-green-50 to-blue-50 rounded-full p-6 w-24 h-24 mx-auto mb-4 flex items-center justify-center border border-green-100">
                <ShoppingBag className="h-12 w-12 text-green-400" />
              </div>
              <h3 className="text-lg font-medium text-gray-900 mb-2">Aucun produit trouvé</h3>
              <p className="text-gray-600 mb-4">
                {authState.isAuthenticated && !selectedPharmacy && authState.userType === 'user'
                  ? 'Vous n\'avez pas encore ajouté de produits ou aucun ne correspond à vos critères.'
                  : authState.userType === 'grossiste'
                  ? 'Aucun produit ne correspond à vos critères de recherche.'
                  : authState.userType === 'labo'
                  ? `Aucun produit ${authState.pharmacy?.laboratoryName} ne correspond à vos critères de recherche.`
                  : selectedPharmacy
                  ? 'Cette pharmacie n\'a pas encore ajouté de produits.'
                  : 'Essayez de modifier vos critères de recherche ou de filtrage.'
                }
              </p>
              {authState.isAuthenticated && !selectedPharmacy && authState.userType !== 'grossiste' && authState.userType !== 'labo' && (
                <button
                  onClick={() => setShowAddProductForm(true)}
                  className="bg-gradient-to-r from-blue-500 to-blue-600 text-white px-6 py-2.5 rounded-lg hover:from-blue-600 hover:to-blue-700 transition-all duration-200 shadow-md hover:shadow-lg flex items-center gap-2 mx-auto"
                >
                  <Plus className="h-4 w-4" />
                  Ajouter votre premier produit
                </button>
              )}
            </div>
          )
        ) : (
          /* Pharmacies Grid */
          filteredPharmacies.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-6">
              {filteredPharmacies.map(pharmacy => {
                const pharmacyProductCount = products.filter(p => p.pharmacyId === pharmacy.id).length;
                return (
                  <PharmacyCard 
                    key={pharmacy.id} 
                    pharmacy={pharmacy}
                    productCount={pharmacyProductCount}
                    onClick={() => handlePharmacyClick(pharmacy)}
                  />
                );
              })}
            </div>
          ) : (
            <div className="text-center py-12">
              <div className="bg-gradient-to-br from-blue-50 to-green-50 rounded-full p-6 w-24 h-24 mx-auto mb-4 flex items-center justify-center border border-blue-100">
                <Building2 className="h-12 w-12 text-blue-400" />
              </div>
              <h3 className="text-lg font-medium text-gray-900 mb-2">Aucune pharmacie trouvée</h3>
              <p className="text-gray-600">
                Essayez de modifier vos critères de recherche.
              </p>
            </div>
          )
        )}
          </>
        )}
      </main>

      {/* Footer */}
      <Suspense fallback={<div className="h-20 bg-gray-100 animate-pulse" />}>
        <Footer />
      </Suspense>



      {/* Add Product Form - External control when needed (pharmacy accounts only) */}
      {showAddProductForm && authState.isAuthenticated && !selectedPharmacy && authState.userType !== 'grossiste' && authState.userType !== 'labo' && (
        <Suspense fallback={<div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"><Loader2 className="h-8 w-8 animate-spin text-white" /></div>}>
          <AddProductForm 
            onAddProduct={handleAddProduct} 
            onClose={() => setShowAddProductForm(false)}
            isOpen={showAddProductForm}
          />
        </Suspense>
      )}





      {/* Edit Product Form */}
      {editingProduct && (
        <Suspense fallback={<div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"><Loader2 className="h-8 w-8 animate-spin text-white" /></div>}>
          <EditProductForm 
            product={editingProduct}
            onEditProduct={handleEditProduct}
            onClose={() => setEditingProduct(null)}
          />
        </Suspense>
      )}

      {/* Product Detail Modal */}
      {selectedProduct && (
        <Suspense fallback={<div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"><Loader2 className="h-8 w-8 animate-spin text-white" /></div>}>
          <ProductDetailModal
            product={selectedProduct}
            isOpen={!!selectedProduct}
            onClose={() => setSelectedProduct(null)}
            isOwner={authState.isAuthenticated && !selectedPharmacy && selectedProduct.pharmacyId === authState.pharmacy?.id}
            onEdit={() => {
              setEditingProduct(selectedProduct);
              setSelectedProduct(null);
            }}
            onDelete={() => {
              handleDeleteProduct(selectedProduct.id);
              setSelectedProduct(null);
            }}
          />
        </Suspense>
      )}

      {/* Login Form */}
      {showLoginForm && (
        <Suspense fallback={<div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"><Loader2 className="h-8 w-8 animate-spin text-white" /></div>}>
          <FirebaseLoginForm 
            onClose={() => setShowLoginForm(false)} 
            onAdminAccess={() => setShowAdminPage(true)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;