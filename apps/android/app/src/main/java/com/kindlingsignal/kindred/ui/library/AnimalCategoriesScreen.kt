package com.kindlingsignal.kindred.ui.library

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.kindlingsignal.kindred.data.api.MediaUrls
import com.kindlingsignal.kindred.data.model.LibraryCategory
import com.kindlingsignal.kindred.data.repository.KindredRepository
import com.kindlingsignal.kindred.ui.components.KindredBackIcon
import com.kindlingsignal.kindred.ui.components.KindredEmptyState
import com.kindlingsignal.kindred.ui.components.KindredImage
import com.kindlingsignal.kindred.ui.components.KindredMeta
import com.kindlingsignal.kindred.ui.components.KindredPillButton
import com.kindlingsignal.kindred.ui.components.KindredTopAppBar
import com.kindlingsignal.kindred.ui.components.MosaicTile
import com.kindlingsignal.kindred.ui.components.photoMosaic
import com.kindlingsignal.kindred.ui.theme.KindredShape
import com.kindlingsignal.kindred.ui.theme.KindredTheme
import com.kindlingsignal.kindred.ui.theme.KindredType
import com.kindlingsignal.kindred.util.formatCount
import com.kindlingsignal.kindred.util.formatDuration
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

@HiltViewModel
class AnimalCategoriesViewModel @Inject constructor(
    private val repository: KindredRepository,
    private val mediaUrls: MediaUrls,
) : ViewModel() {
    data class State(
        val categories: List<LibraryCategory> = emptyList(),
        val tiles: List<MosaicTile> = emptyList(),
        val nextCursor: String? = null,
        val loading: Boolean = false,
        val loaded: Boolean = false,
        val failed: Boolean = false,
    )

    private val _state = MutableStateFlow(State())
    val state = _state.asStateFlow()

    fun open(category: LibraryCategory?) {
        if (!_state.value.loaded) load(category)
    }

    fun thumbnail(photoId: String) = mediaUrls.thumb(photoId)

    fun load(category: LibraryCategory?, cursor: String? = null) {
        val previous = _state.value
        if (previous.loading) return
        _state.value = previous.copy(loading = true, failed = false)
        viewModelScope.launch {
            try {
                _state.value = if (category == null) {
                    State(categories = repository.getAnimalCategories(), loaded = true)
                } else {
                    val page = repository.getAnimalCategoryPhotos(category.sourceLabel, cursor)
                    val tiles = page.photos.map { photo ->
                        MosaicTile(
                            id = photo.photoId,
                            imageUrl = thumbnail(photo.photoId),
                            label = photo.photoTitle?.takeIf { it.isNotBlank() } ?: "Photo",
                            isVideo = photo.isVideo,
                            durationLabel = formatDuration(photo.durationSeconds),
                        )
                    }
                    State(
                        tiles = if (cursor == null) tiles else previous.tiles + tiles,
                        nextCursor = page.nextCursor,
                        loaded = true,
                    )
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                _state.value = previous.copy(loading = false, loaded = true, failed = true)
            }
        }
    }
}

@Composable
fun AnimalCategoriesScreen(
    category: LibraryCategory?,
    onBack: () -> Unit,
    onCategoryClick: (LibraryCategory) -> Unit,
    onPhotoClick: (List<MosaicTile>, Int) -> Unit,
    viewModel: AnimalCategoriesViewModel = hiltViewModel(
        key = category?.let { "animal-category:${it.sourceLabel}" } ?: "animal-categories",
    ),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(category) { viewModel.open(category) }

    LazyColumn(modifier = Modifier.fillMaxSize()) {
        item("header") {
            KindredTopAppBar(
                title = category?.name ?: "Animals",
                navigationIcon = KindredBackIcon,
                navigationLabel = "Back",
                onNavigationClick = onBack,
            )
        }

        if (category == null) {
            items(state.categories, key = { it.sourceLabel }) { animal ->
                Row(
                    modifier = Modifier.fillMaxWidth()
                        .clickable { onCategoryClick(animal) }
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    KindredImage(
                        url = viewModel.thumbnail(animal.coverPhotoId),
                        contentDescription = null,
                        modifier = Modifier.size(68.dp).clip(KindredShape.Medium),
                    )
                    Column {
                        Text(animal.name, style = KindredType.CardTitle, color = KindredTheme.colors.inkPrimary)
                        KindredMeta(formatCount(animal.photoCount))
                    }
                }
            }
        } else if (state.tiles.isNotEmpty()) {
            photoMosaic(
                tiles = state.tiles,
                keyPrefix = "animal-photos",
                rowHeight = 116.dp,
                onTileClick = { tile -> onPhotoClick(state.tiles, state.tiles.indexOf(tile)) },
            )
        }

        if (state.loaded && !state.loading && !state.failed && state.categories.isEmpty() && state.tiles.isEmpty()) {
            item("empty") {
                KindredEmptyState(
                    title = if (category == null) "No animal categories yet" else "No photos yet",
                    body = "Photos appear here after UGREEN tags are synced.",
                )
            }
        }

        if (state.failed || state.loading || state.nextCursor != null) {
            item("paging") {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    if (state.loading) {
                        Text("Loading…", color = KindredTheme.colors.inkBody)
                    } else {
                        KindredPillButton(
                            label = if (state.failed) "Try again" else "Load more",
                            onClick = { viewModel.load(category, state.nextCursor) },
                        )
                    }
                }
            }
        }

        item("tail") { Spacer(Modifier.height(120.dp)) }
    }
}
