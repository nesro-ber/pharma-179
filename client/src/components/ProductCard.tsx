import React from 'react';
import { Package, AlertCircle, MapPin, Phone } from 'lucide-react';
import { Product } from '../lib/types';
import { analyticsService } from '../services/analyticsService';

interface ProductCardProps {
  product: Product;
  isOwner?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
  onClick?: () => void;
  compact?: boolean;
}

const ProductCard: React.FC<ProductCardProps> = React.memo(({ 
  product, 
  isOwner = false, 
  onEdit, 
  onDelete, 
  onClick,
  compact = false
}) => {
  const getTypeBadgeColor = (type: string) => {
    switch (type) {
      case 'Pharmaceutique':
        return 'bg-gradient-to-r from-green-100 to-green-50 text-green-800 border border-green-200';
      case 'Parapharma':
        return 'bg-gradient-to-r from-blue-100 to-blue-50 text-blue-800 border border-blue-200';
      case 'Cosmétique':
        return 'bg-gradient-to-r from-pink-100 to-pink-50 text-pink-800 border border-pink-200';
      default:
        return 'bg-gradient-to-r from-gray-100 to-gray-50 text-gray-800 border border-gray-200';
    }
  };

  const getProductImage = (type: string) => {
    // If product has custom image, use it, otherwise use default based on type
    if (product.imageUrl) {
      return product.imageUrl;
    }
    
    // Default images from Pexels for different product types
    switch (type) {
      case 'Pharmaceutique':
        return 'https://images.pexels.com/photos/3683074/pexels-photo-3683074.jpeg?auto=compress&cs=tinysrgb&w=300&h=200&fit=crop';
      case 'Parapharma':
        return 'https://images.pexels.com/photos/4386467/pexels-photo-4386467.jpeg?auto=compress&cs=tinysrgb&w=300&h=200&fit=crop';
      case 'Cosmétique':
        return 'https://images.pexels.com/photos/3685530/pexels-photo-3685530.jpeg?auto=compress&cs=tinysrgb&w=300&h=200&fit=crop';
      default:
        return 'https://images.pexels.com/photos/3683074/pexels-photo-3683074.jpeg?auto=compress&cs=tinysrgb&w=300&h=200&fit=crop';
    }
  };

  const handleCardClick = async (e: React.MouseEvent) => {
    // Don't trigger onClick if clicking on edit/delete buttons
    if (isOwner && (e.target as HTMLElement).closest('.owner-actions')) {
      return;
    }
    
    // Track the product click for analytics
    try {
      await analyticsService.trackProductClick(product.id, product.name);
    } catch (error) {
      console.error('Error tracking product click:', error);
      // Don't block the user interaction if analytics fails
    }
    
    onClick?.();
  };

  return (
    <div 
      className="bg-white/90 backdrop-blur-sm rounded-xl shadow-md border border-green-100 hover:shadow-xl transition-all duration-300 hover:scale-[1.02] hover:border-green-200 overflow-hidden cursor-pointer group w-full"
      onClick={handleCardClick}
    >
      {/* Product Image */}
      <div className="relative overflow-hidden" style={{ height: compact ? '100px' : '140px' }}>
        <img 
          src={getProductImage(product.type)}
          alt={product.name}
          className="w-full object-cover object-center group-hover:scale-105 transition-transform duration-300"
          style={{ 
            height: compact ? '100px' : '140px',
            minHeight: compact ? '100px' : '140px',
            maxHeight: compact ? '100px' : '140px',
            width: '100%',
            minWidth: '100%',
            maxWidth: '100%'
          }}
          loading="lazy"
          decoding="async"
          onError={(e) => {
            // Fallback to default image if custom image fails to load
            const target = e.target as HTMLImageElement;
            if (target.src !== getProductImage(product.type)) {
              target.src = getProductImage(product.type);
            }
          }}
        />
        
        {/* Type Badge */}
        <div className="absolute top-2 left-2">
          <span className={`${getTypeBadgeColor(product.type)} text-xs font-semibold px-2 py-1 rounded-full shadow-sm backdrop-blur-sm`}>
            {product.type}
          </span>
        </div>

        {/* Stock Status */}
        {product.stockStatus && (
          <div className="absolute top-2 right-2">
            <span className={`text-xs font-semibold px-2 py-1 rounded-full shadow-sm backdrop-blur-sm ${
              product.stockStatus === 'Disponible' 
                ? 'bg-green-500/90 text-white' 
                : 'bg-red-500/90 text-white'
            }`}>
              {product.stockStatus}
            </span>
          </div>
        )}

        {/* Owner Actions Overlay */}
        {isOwner && (
          <div className="owner-actions absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center gap-3">
            <button
              onClick={(e) => {
                e.stopPropagation();
                onEdit?.();
              }}
              className="bg-blue-500 hover:bg-blue-600 text-white p-2 rounded-lg transition-colors duration-200 shadow-lg"
              title="Modifier"
            >
              <Package className="h-4 w-4" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDelete?.();
              }}
              className="bg-red-500 hover:bg-red-600 text-white p-2 rounded-lg transition-colors duration-200 shadow-lg"
              title="Supprimer"
            >
              <AlertCircle className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {/* Product Details */}
      <div className={compact ? "p-2" : "p-4"}>
        <h3 className={`font-bold ${compact ? 'text-sm' : 'text-lg'} text-gray-900 mb-1 group-hover:text-green-700 transition-colors duration-200 line-clamp-2`}>
          {product.name}
        </h3>
        
        {!compact && (
          <p className="text-sm text-gray-600 mb-2 truncate">
            {product.description || 'Aucune description disponible'}
          </p>
        )}
        
        {/* Price */}
        <div className={`flex items-center justify-between ${compact ? 'mb-1' : 'mb-3'}`}>
          <span className={`${compact ? 'text-sm' : 'text-xl'} font-bold text-green-600`}>
            {product.price.toFixed(2)} DA
          </span>
          {product.originalPrice && product.originalPrice > product.price && (
            <span className="text-xs text-gray-400 line-through">
              {product.originalPrice.toFixed(2)} DA
            </span>
          )}
        </div>
        
        {/* Pharmacy Info */}
        <div className={`text-xs text-gray-500 ${compact ? 'mb-1' : 'mb-2'} space-y-1`}>
          <div className="font-medium truncate">
            {product.pharmacyName}
          </div>
          {!compact && (
            <div className="truncate">
              {product.pharmacyLocation}
            </div>
          )}
        </div>
        
        {/* Laboratory - only show in full mode */}
        {!compact && product.laboratory && (
          <div className="text-xs text-gray-600 mb-2">
            <span className="font-medium">Labo: </span>
            {product.laboratory}
          </div>
        )}

        {/* Contact Actions - only show in full mode */}
        {!compact && (
          <div className="flex items-center gap-2 mt-3">
            {/* Phone Number */}
            {product.phoneNumber && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  window.open(`tel:${product.phoneNumber}`, '_self');
                }}
                className="flex items-center gap-1 text-xs text-gray-600 hover:text-green-600 transition-colors group/phone"
                title={`Appeler: ${product.phoneNumber}`}
              >
                <Phone className="h-3 w-3 group-hover/phone:text-green-600" />
                <span className="truncate max-w-[80px]">{product.phoneNumber}</span>
              </button>
            )}

            {/* Google Maps Location */}
            {product.googleMapsUrl && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  window.open(product.googleMapsUrl, '_blank');
                }}
                className="flex items-center gap-1 text-xs text-gray-600 hover:text-green-600 transition-colors group/map"
                title="Voir sur Google Maps"
              >
                <MapPin className="h-3 w-3 group-hover/map:text-green-600" />
                <span>Localisation</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

export default ProductCard;